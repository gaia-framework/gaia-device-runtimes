import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import type { Readable, Writable } from "node:stream";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  RealtimeMediaPublisherError,
  type RealtimeMediaPublisherFailureCode,
  type RealtimeMediaPublisherCloseResult,
  type RealtimeMediaPublisherHandle,
  type RealtimeMediaPublisherRequest,
  type RealtimeMediaRuntimeSource,
} from "@gaia-framework/local-agent";
import { PiCameraActivityCoordinator } from "./PiCameraActivityCoordinator.js";

const STARTUP_TIMEOUT_MS = 15_000;
const MAXIMUM_RECONNECT_DELAY_MS = 15_000;
const PROBE_TIMEOUT_MS = 10_000;
const PROFILE_PROBE_TIMEOUT_MS = 10_000;
const MAXIMUM_STATUS_BYTES = 1_024;

type PiRealtimeMediaProfile = RealtimeMediaRuntimeSource["descriptor"]["profiles"][number];

const CONSERVATIVE_PROFILE: PiRealtimeMediaProfile = {
  id: "720p15",
  kind: "video",
  width: 1280,
  height: 720,
  framesPerSecond: 15,
  codec: "h264",
  bitrateBps: 2_000_000,
};

const OPTIONAL_PROFILES: readonly PiRealtimeMediaProfile[] = [
  {
    id: "720p30",
    kind: "video",
    width: 1280,
    height: 720,
    framesPerSecond: 30,
    codec: "h264",
    bitrateBps: 4_000_000,
  },
  {
    id: "1080p30",
    kind: "video",
    width: 1920,
    height: 1080,
    framesPerSecond: 30,
    codec: "h264",
    bitrateBps: 8_000_000,
  },
  {
    id: "480p58",
    kind: "video",
    width: 640,
    height: 480,
    framesPerSecond: 58,
    codec: "h264",
    bitrateBps: 4_000_000,
  },
];

export type PiRealtimeMediaPublisherFailureCode = RealtimeMediaPublisherFailureCode;

export type PiRealtimeMediaPublisherDiagnostic =
  | {
    phase: "attempt_closed" | "retry_failed";
    reason: string;
    retryDelayMs?: number;
  }
  | {
    phase: "rtp_retransmission";
    requests: number;
    fulfilledRequests: number;
  }
  | {
    phase: "rtp_repair_capability";
    offered: boolean;
    negotiated: boolean;
    senders: number;
  }
  | {
    phase: "h264_access_units";
    buffers: number;
    frames: number;
    headers: number;
  };

export type PiRealtimeMediaPublisherReadiness =
  | { ready: true }
  | { ready: false; failureCode: PiRealtimeMediaPublisherFailureCode };

export class PiRealtimeMediaPublisherError extends RealtimeMediaPublisherError {
  constructor(readonly code: PiRealtimeMediaPublisherFailureCode) {
    super(code);
    this.name = "PiRealtimeMediaPublisherError";
  }
}

type ProcessProbe = (command: string, arguments_: readonly string[], timeoutMs: number) => Promise<boolean>;
type DiagnosticReporter = (diagnostic: PiRealtimeMediaPublisherDiagnostic) => void;

interface PublisherAttempt {
  camera: ChildProcess;
  helper: ChildProcess;
  disconnectCameraOutput: () => void;
  closed: Promise<RealtimeMediaPublisherCloseResult>;
}

export class RpicamWhipPublisher implements RealtimeMediaRuntimeSource {
  private readonly supportedProfiles: PiRealtimeMediaProfile[] = [CONSERVATIVE_PROFILE];
  private lowLatencySupported = false;

  readonly descriptor: RealtimeMediaRuntimeSource["descriptor"] = {
    sourceId: "pi-camera",
    kinds: ["video" as const],
    publisherModes: ["whip" as const],
    profiles: this.supportedProfiles,
  };

  private readinessPromise?: Promise<PiRealtimeMediaPublisherReadiness>;

  constructor(
    private readonly coordinator: PiCameraActivityCoordinator,
    private readonly helperPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "rpicamWhipPublisherHelper.py"),
    private readonly processProbe: ProcessProbe = runProcessProbe,
    private readonly reportDiagnostic: DiagnosticReporter = () => undefined,
  ) {}

  readiness(): Promise<PiRealtimeMediaPublisherReadiness> {
    this.readinessPromise ??= this.probeReadiness();
    return this.readinessPromise;
  }

  async start(request: RealtimeMediaPublisherRequest, signal: AbortSignal): Promise<RealtimeMediaPublisherHandle> {
    const readiness = await this.readiness();
    if (!readiness.ready) throw new PiRealtimeMediaPublisherError(readiness.failureCode);
    const releaseCamera = this.coordinator.beginStream(request.sessionId);
    const listeners = new Set<(state: "live" | "reconnecting", reason?: string) => void>();
    let activeAttempt: PublisherAttempt | undefined;
    let startingAttempt: PublisherAttempt | undefined;
    let stopping = false;
    let reconnectDelayMs = 1_000;
    let leaseExpiresAt = Date.parse(request.leaseExpiresAt);
    let resolveClosed!: (result: RealtimeMediaPublisherCloseResult) => void;
    const closed = new Promise<RealtimeMediaPublisherCloseResult>(resolve => { resolveClosed = resolve; });

    const startAttempt = async (): Promise<PublisherAttempt> => {
      const camera = spawn("rpicam-vid", buildRpicamArguments(request.profile, {
        lowLatency: this.lowLatencySupported,
      }), {
        stdio: ["ignore", "pipe", "pipe"],
        detached: process.platform !== "win32",
      });
      const helper = spawn("python3", [this.helperPath], {
        stdio: ["pipe", "ignore", "pipe", "pipe", "pipe"],
        detached: process.platform !== "win32",
      });
      camera.stderr?.resume();
      helper.stderr?.resume();
      const credentialPipe = helper.stdio[3];
      const statusPipe = helper.stdio[4];
      if (!camera.stdout || !helper.stdin || !credentialPipe || typeof credentialPipe === "number"
        || !statusPipe || typeof statusPipe === "number" || !("on" in statusPipe)) {
        stopAttempt({ camera, helper });
        throw new PiRealtimeMediaPublisherError("realtime_media_publisher_pipe_unavailable");
      }
      const disconnectCameraOutput = pipeCameraOutput(camera.stdout, helper.stdin);
      (credentialPipe as Writable).end(Buffer.from(JSON.stringify({
        endpoint: request.grant.endpoint,
        bearerToken: request.grant.bearerToken,
        frameRate: request.profile.framesPerSecond ?? 15,
      }), "utf8"));
      const attempt = {
        camera,
        helper,
        disconnectCameraOutput,
        closed: observeAttempt(camera, helper, disconnectCameraOutput),
      };
      startingAttempt = attempt;
      try {
        await waitForStartup(camera, helper, statusPipe as Readable, this.reportDiagnostic);
        startingAttempt = undefined;
        return attempt;
      } catch (error) {
        startingAttempt = undefined;
        stopAttempt(attempt);
        await attempt.closed.catch(() => undefined);
        throw error;
      }
    };

    try {
      activeAttempt = await startAttempt();
    } catch (error) {
      releaseCamera();
      throw error;
    }

    const reconnect = async (): Promise<RealtimeMediaPublisherCloseResult | undefined> => {
      while (!activeAttempt && !stopping && !signal.aborted) {
        await abortableDelay(reconnectDelayMs, signal);
        if (stopping || signal.aborted) return { state: "stopped" };
        if (!hasUnexpiredPublisherLease(leaseExpiresAt)) {
          return { state: "expired", reason: "publisher_lease_expired" };
        }
        try {
          activeAttempt = await startAttempt();
          reconnectDelayMs = 1_000;
          for (const listener of listeners) listener("live");
        } catch (error) {
          this.reportDiagnostic({
            phase: "retry_failed",
            reason: readPublisherFailureCode(error),
            retryDelayMs: reconnectDelayMs,
          });
          reconnectDelayMs = Math.min(MAXIMUM_RECONNECT_DELAY_MS, reconnectDelayMs * 2);
        }
      }
      return undefined;
    };

    const run = async (): Promise<RealtimeMediaPublisherCloseResult> => {
      try {
        while (activeAttempt) {
          const result = await activeAttempt.closed;
          activeAttempt = undefined;
          if (stopping || signal.aborted) return { state: "stopped" };
          this.reportDiagnostic({ phase: "attempt_closed", reason: result.reason ?? "publisher_interrupted" });
          if (!hasUnexpiredPublisherLease(leaseExpiresAt)) {
            return { state: "expired", reason: "publisher_lease_expired" };
          }
          for (const listener of listeners) listener("reconnecting", result.reason ?? "publisher_interrupted");
          const terminal = await reconnect();
          if (terminal) return terminal;
        }
        return { state: "failed", reason: "publisher_unavailable" };
      } catch {
        return signal.aborted
          ? { state: "stopped" }
          : { state: "failed", reason: "publisher_reconnect_failed" };
      } finally {
        releaseCamera();
      }
    };
    void run().then(resolveClosed);

    const abort = () => {
      stopping = true;
      if (activeAttempt) stopAttempt(activeAttempt);
      if (startingAttempt) stopAttempt(startingAttempt);
    };
    signal.addEventListener("abort", abort, { once: true });

    return {
      closed,
      onState(handler) {
        listeners.add(handler);
        return () => listeners.delete(handler);
      },
      renewLease(value) {
        const renewedLeaseExpiresAt = Date.parse(value);
        if (Number.isFinite(renewedLeaseExpiresAt)) leaseExpiresAt = renewedLeaseExpiresAt;
      },
      async restart() {
        if (stopping || signal.aborted) return;
        if (activeAttempt) stopAttempt(activeAttempt);
        if (startingAttempt) stopAttempt(startingAttempt);
      },
      async stop() {
        abort();
        await closed.catch(() => undefined);
        signal.removeEventListener("abort", abort);
      },
    };
  }

  private async probeReadiness(): Promise<PiRealtimeMediaPublisherReadiness> {
    if (!existsSync(this.helperPath)) {
      return { ready: false, failureCode: "realtime_media_dependency_missing" };
    }
    if (!await this.processProbe("rpicam-vid", ["--version"], PROBE_TIMEOUT_MS)) {
      return { ready: false, failureCode: "realtime_media_camera_unavailable" };
    }
    if (!await this.processProbe("python3", ["-c", buildGStreamerProbe()], PROBE_TIMEOUT_MS)) {
      return { ready: false, failureCode: "realtime_media_dependency_missing" };
    }
    this.lowLatencySupported = await this.probeProfile(CONSERVATIVE_PROFILE, true);
    if (!this.lowLatencySupported && !await this.probeProfile(CONSERVATIVE_PROFILE, false)) {
      return { ready: false, failureCode: "realtime_media_camera_unavailable" };
    }
    for (const profile of OPTIONAL_PROFILES) {
      if (await this.probeProfile(profile)) this.supportedProfiles.push(profile);
    }
    return { ready: true };
  }

  private probeProfile(
    profile: PiRealtimeMediaProfile,
    lowLatency = this.lowLatencySupported,
  ): Promise<boolean> {
    return this.processProbe("rpicam-vid", buildRpicamArguments(profile, {
      lowLatency,
      timeoutMs: 2_000,
      output: "/dev/null",
    }), PROFILE_PROBE_TIMEOUT_MS);
  }
}

export function hasUnexpiredPublisherLease(leaseExpiresAt: number, now = Date.now()): boolean {
  return Number.isFinite(leaseExpiresAt) && leaseExpiresAt > now;
}

export function buildGStreamerProbe(): string {
  return [
    "import gi",
    "gi.require_version('Gst', '1.0')",
    "from gi.repository import Gst",
    "Gst.init(None)",
    "version = Gst.version()",
    "gi.require_version('GstWebRTC', '1.0') if version[:2] == (1, 22) else None",
    "webrtc = getattr(__import__('gi.repository', fromlist=['GstWebRTC']), 'GstWebRTC') if version[:2] == (1, 22) else None",
    "required = ('appsrc', 'capsfilter', 'h264parse', 'whipclientsink') if version >= (1, 24, 0, 0) else ('appsrc', 'capsfilter', 'h264parse', 'rtph264pay', 'rtprtxsend', 'whipsink') if version[:2] == (1, 22) else ()",
    "raise SystemExit(0 if required and all(Gst.ElementFactory.find(name) for name in required) else 2)",
  ].join("; ");
}

export function buildRpicamArguments(
  profile: RealtimeMediaPublisherRequest["profile"],
  options: { lowLatency?: boolean; timeoutMs?: number; output?: string } = {},
): string[] {
  const arguments_ = [
    "--codec", "h264",
    // Pi 5 uses rpicam-apps' libav encoder for H.264. An explicit muxer is required when stdout has
    // no filename extension from which libav could infer the elementary-stream format.
    "--libav-format", "h264",
    "--inline", "--flush", "--nopreview",
    "--width", String(profile.width ?? 1280),
    "--height", String(profile.height ?? 720),
    "--framerate", String(profile.framesPerSecond ?? 15),
    "--intra", String(Math.max(1, profile.framesPerSecond ?? 15)),
    "--bitrate", String(profile.bitrateBps ?? 2_000_000),
    "--timeout", String(options.timeoutMs ?? 0), "--output", options.output ?? "-",
  ];
  if (options.lowLatency) {
    // rpicam-apps' Pi 5 preset enables both four slices and x264 sliced threading. Override both
    // final x264 settings so downstream WebRTC receives one complete picture per access unit while
    // x264 can still use automatic frame threading for the higher-resolution profiles.
    arguments_.splice(
      4,
      0,
      "--low-latency",
      "--libav-video-codec-opts",
      "x264opts=slices=1:sliced-threads=0",
    );
  }
  return arguments_;
}

function waitForStartup(
  camera: ChildProcess,
  helper: ChildProcess,
  statusPipe: Readable,
  reportDiagnostic: DiagnosticReporter,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let statusBuffer = "";
    const finish = (error?: PiRealtimeMediaPublisherError) => {
      if (settled) return;
      settled = true;
      clearTimeout(startupDeadline);
      statusPipe.removeListener("data", onStatusData);
      camera.removeListener("error", onCameraError);
      helper.removeListener("error", onHelperError);
      camera.removeListener("exit", onCameraExit);
      helper.removeListener("exit", onHelperExit);
      error ? reject(error) : resolve();
    };
    const onStatusData = (chunk: Buffer | string) => {
      statusBuffer += chunk.toString();
      if (statusBuffer.length > MAXIMUM_STATUS_BYTES) {
        finish(new PiRealtimeMediaPublisherError("realtime_media_publisher_start_failed"));
        return;
      }
      const lines = statusBuffer.split("\n");
      statusBuffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line === "ready") {
          monitorRuntimeStatus(helper, statusPipe, reportDiagnostic);
          finish();
          return;
        }
        if (isPublisherFailureCode(line)) {
          finish(new PiRealtimeMediaPublisherError(line));
          return;
        }
      }
    };
    const onCameraError = () => finish(new PiRealtimeMediaPublisherError("realtime_media_camera_unavailable"));
    const onHelperError = () => finish(new PiRealtimeMediaPublisherError("realtime_media_publisher_start_failed"));
    const onCameraExit = () => finish(new PiRealtimeMediaPublisherError("realtime_media_camera_unavailable"));
    const onHelperExit = () => finish(new PiRealtimeMediaPublisherError("realtime_media_publisher_start_failed"));
    const startupDeadline = setTimeout(
      () => finish(new PiRealtimeMediaPublisherError("realtime_media_publisher_start_timeout")),
      STARTUP_TIMEOUT_MS,
    );
    startupDeadline.unref();
    statusPipe.on("data", onStatusData);
    camera.once("error", onCameraError);
    helper.once("error", onHelperError);
    camera.once("exit", onCameraExit);
    helper.once("exit", onHelperExit);
  });
}

function monitorRuntimeStatus(
  helper: ChildProcess,
  statusPipe: Readable,
  reportDiagnostic: DiagnosticReporter,
): void {
  let buffer = "";
  const cleanup = () => {
    statusPipe.removeListener("data", onData);
    helper.removeListener("exit", cleanup);
    helper.removeListener("error", cleanup);
  };
  const onData = (chunk: Buffer | string) => {
    buffer += chunk.toString();
    if (buffer.length > MAXIMUM_STATUS_BYTES) {
      cleanup();
      return;
    }
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const diagnostic = parseRtpRetransmissionStatus(line)
        ?? parseRtpRepairCapabilityStatus(line)
        ?? parseH264AccessUnitStatus(line);
      if (diagnostic) reportDiagnostic(diagnostic);
    }
  };
  statusPipe.on("data", onData);
  helper.once("exit", cleanup);
  helper.once("error", cleanup);
}

export function parseRtpRetransmissionStatus(
  line: string,
): Extract<PiRealtimeMediaPublisherDiagnostic, { phase: "rtp_retransmission" }> | undefined {
  const match = /^rtp_retransmission requests=(\d+) fulfilled=(\d+)$/.exec(line);
  if (!match) return undefined;
  const requests = Number(match[1]);
  const fulfilledRequests = Number(match[2]);
  if (!Number.isSafeInteger(requests) || !Number.isSafeInteger(fulfilledRequests)) return undefined;
  return { phase: "rtp_retransmission", requests, fulfilledRequests };
}

export function parseRtpRepairCapabilityStatus(
  line: string,
): Extract<PiRealtimeMediaPublisherDiagnostic, { phase: "rtp_repair_capability" }> | undefined {
  const match = /^rtp_repair offered=([01]) negotiated=([01]) senders=(\d+)$/.exec(line);
  if (!match) return undefined;
  const senders = Number(match[3]);
  if (!Number.isSafeInteger(senders)) return undefined;
  return {
    phase: "rtp_repair_capability",
    offered: match[1] === "1",
    negotiated: match[2] === "1",
    senders,
  };
}

export function parseH264AccessUnitStatus(
  line: string,
): Extract<PiRealtimeMediaPublisherDiagnostic, { phase: "h264_access_units" }> | undefined {
  const match = /^h264_access_units buffers=(\d+) frames=(\d+) headers=(\d+)$/.exec(line);
  if (!match) return undefined;
  const buffers = Number(match[1]);
  const frames = Number(match[2]);
  const headers = Number(match[3]);
  if (![buffers, frames, headers].every(Number.isSafeInteger)) return undefined;
  if (frames + headers !== buffers) return undefined;
  return { phase: "h264_access_units", buffers, frames, headers };
}

function isPublisherFailureCode(value: string): value is PiRealtimeMediaPublisherFailureCode {
  return value === "realtime_media_dependency_missing"
    || value === "realtime_media_camera_unavailable"
    || value === "realtime_media_publisher_pipe_unavailable"
    || value === "realtime_media_publisher_start_timeout"
    || value === "realtime_media_publisher_start_failed";
}

function runProcessProbe(command: string, arguments_: readonly string[], timeoutMs: number): Promise<boolean> {
  return new Promise(resolve => {
    const child = spawn(command, [...arguments_], { stdio: "ignore", windowsHide: true });
    let settled = false;
    const finish = (ready: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(ready);
    };
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      finish(false);
    }, timeoutMs);
    timeout.unref();
    child.once("error", () => finish(false));
    child.once("exit", code => finish(code === 0));
  });
}

function observeAttempt(
  camera: ChildProcess,
  helper: ChildProcess,
  disconnectCameraOutput: () => void,
): Promise<RealtimeMediaPublisherCloseResult> {
  return new Promise(resolve => {
    let settled = false;
    const finish = (component: "camera" | "publisher", code: number | null) => {
      if (settled) return;
      settled = true;
      disconnectCameraOutput();
      stopProcessGroup(camera);
      stopProcessGroup(helper);
      resolve((code ?? 0) === 0
        ? { state: "stopped", reason: `${component}_process_ended` }
        : { state: "failed", reason: `${component}_process_failed` });
    };
    camera.once("exit", code => finish("camera", code));
    helper.once("exit", code => finish("publisher", code));
    camera.once("error", () => finish("camera", 1));
    helper.once("error", () => finish("publisher", 1));
  });
}

function readPublisherFailureCode(error: unknown): PiRealtimeMediaPublisherFailureCode {
  return error instanceof PiRealtimeMediaPublisherError
    ? error.code
    : "realtime_media_publisher_start_failed";
}

function stopAttempt(
  attempt: Pick<PublisherAttempt, "camera" | "helper"> & Partial<Pick<PublisherAttempt, "disconnectCameraOutput">>,
): void {
  attempt.disconnectCameraOutput?.();
  stopProcessGroup(attempt.camera);
  stopProcessGroup(attempt.helper);
}

export function pipeCameraOutput(cameraOutput: Readable, helperInput: Writable): () => void {
  let disconnected = false;
  const handleHelperInputError = () => undefined;
  const removeErrorHandler = () => helperInput.removeListener("error", handleHelperInputError);
  helperInput.on("error", handleHelperInputError);
  helperInput.once("close", removeErrorHandler);
  cameraOutput.pipe(helperInput);

  return () => {
    if (disconnected) return;
    disconnected = true;
    cameraOutput.unpipe(helperInput);
    if (!helperInput.destroyed && !helperInput.writableEnded) helperInput.end();
  };
}

function stopProcessGroup(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return;
  try {
    if (process.platform !== "win32") process.kill(-child.pid, "SIGTERM");
    else child.kill("SIGTERM");
  } catch {
    child.kill("SIGTERM");
  }
  const force = setTimeout(() => {
    if (child.exitCode === null) child.kill("SIGKILL");
  }, 5_000);
  force.unref();
}

async function abortableDelay(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return;
  await new Promise<void>(resolve => {
    const timer = setTimeout(done, milliseconds);
    timer.unref();
    signal.addEventListener("abort", done, { once: true });
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
  });
}
