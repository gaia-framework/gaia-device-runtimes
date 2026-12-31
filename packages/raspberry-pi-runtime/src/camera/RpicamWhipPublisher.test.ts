import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { PiCameraActivityCoordinator } from "./PiCameraActivityCoordinator.js";
import {
  buildGStreamerProbe,
  buildRpicamArguments,
  hasUnexpiredPublisherLease,
  parseH264AccessUnitStatus,
  parseRtpRepairCapabilityStatus,
  parseRtpRetransmissionStatus,
  pipeCameraOutput,
  PiRealtimeMediaPublisherError,
  RpicamWhipPublisher,
} from "./RpicamWhipPublisher.js";

test("Pi WHIP publisher handles helper-input EPIPE and disconnects the camera before teardown", () => {
  const cameraOutput = new PassThrough();
  const helperInput = new PassThrough();
  const disconnect = pipeCameraOutput(cameraOutput, helperInput);
  const error = Object.assign(new Error("write EPIPE"), { code: "EPIPE" });

  assert.doesNotThrow(() => helperInput.emit("error", error));
  disconnect();
  disconnect();

  assert.equal(helperInput.writableEnded, true);
  assert.equal(cameraOutput.unpipe(helperInput), cameraOutput);
});

test("Pi WHIP reconnect authority follows the current GAIA lease", () => {
  const now = Date.now();
  assert.equal(hasUnexpiredPublisherLease(now - 1, now), false);
  assert.equal(hasUnexpiredPublisherLease(now + 1, now), true);
  assert.equal(hasUnexpiredPublisherLease(Number.NaN, now), false);
});

test("Pi WHIP publisher declares the H.264 stream format when writing to stdout", () => {
  const arguments_ = buildRpicamArguments({
    id: "720p15",
    kind: "video",
    width: 1280,
    height: 720,
    framesPerSecond: 15,
    codec: "h264",
    bitrateBps: 2_000_000,
  });

  assert.deepEqual(arguments_.slice(0, 4), ["--codec", "h264", "--libav-format", "h264"]);
  assert.ok(arguments_.includes("--flush"));
  assert.deepEqual(arguments_.slice(arguments_.indexOf("--intra"), arguments_.indexOf("--intra") + 2), ["--intra", "15"]);
  assert.deepEqual(arguments_.slice(-4), ["--timeout", "0", "--output", "-"]);
});

test("Pi WHIP publisher applies a qualified low-latency profile without changing grant handling", () => {
  const arguments_ = buildRpicamArguments({
    id: "720p30",
    kind: "video",
    width: 1280,
    height: 720,
    framesPerSecond: 30,
    codec: "h264",
    bitrateBps: 4_000_000,
  }, { lowLatency: true, timeoutMs: 2_000, output: "/dev/null" });

  assert.ok(arguments_.includes("--low-latency"));
  assert.deepEqual(
    arguments_.slice(
      arguments_.indexOf("--libav-video-codec-opts"),
      arguments_.indexOf("--libav-video-codec-opts") + 2,
    ),
    ["--libav-video-codec-opts", "x264opts=slices=1:sliced-threads=0"],
  );
  assert.deepEqual(arguments_.slice(arguments_.indexOf("--framerate"), arguments_.indexOf("--framerate") + 2), ["--framerate", "30"]);
  assert.deepEqual(arguments_.slice(arguments_.indexOf("--intra"), arguments_.indexOf("--intra") + 2), ["--intra", "30"]);
  assert.deepEqual(arguments_.slice(arguments_.indexOf("--bitrate"), arguments_.indexOf("--bitrate") + 2), ["--bitrate", "4000000"]);
  assert.deepEqual(arguments_.slice(-4), ["--timeout", "2000", "--output", "/dev/null"]);
});

test("Pi WHIP publisher builds honest higher-resolution and high-frame-rate candidates", () => {
  const candidates = [
    {
      profile: {
        id: "1080p30",
        kind: "video" as const,
        width: 1920,
        height: 1080,
        framesPerSecond: 30,
        codec: "h264" as const,
        bitrateBps: 8_000_000,
      },
      expected: ["1920", "1080", "30", "30", "8000000"],
    },
    {
      profile: {
        id: "480p58",
        kind: "video" as const,
        width: 640,
        height: 480,
        framesPerSecond: 58,
        codec: "h264" as const,
        bitrateBps: 4_000_000,
      },
      expected: ["640", "480", "58", "58", "4000000"],
    },
  ];

  for (const { profile, expected } of candidates) {
    const arguments_ = buildRpicamArguments(profile, {
      lowLatency: true,
      timeoutMs: 2_000,
      output: "/dev/null",
    });
    assert.deepEqual(arguments_.slice(arguments_.indexOf("--width") + 1, arguments_.indexOf("--width") + 2), [expected[0]]);
    assert.deepEqual(arguments_.slice(arguments_.indexOf("--height") + 1, arguments_.indexOf("--height") + 2), [expected[1]]);
    assert.deepEqual(arguments_.slice(arguments_.indexOf("--framerate") + 1, arguments_.indexOf("--framerate") + 2), [expected[2]]);
    assert.deepEqual(arguments_.slice(arguments_.indexOf("--intra") + 1, arguments_.indexOf("--intra") + 2), [expected[3]]);
    assert.deepEqual(arguments_.slice(arguments_.indexOf("--bitrate") + 1, arguments_.indexOf("--bitrate") + 2), [expected[4]]);
    assert.ok(arguments_.includes("x264opts=slices=1:sliced-threads=0"));
  }
});

test("Pi WHIP publisher reports ready only after all local dependencies pass", async () => {
  const commands: Array<{ command: string; arguments_: readonly string[] }> = [];
  const publisher = new RpicamWhipPublisher(
    new PiCameraActivityCoordinator(),
    fileURLToPath(new URL("./rpicamWhipPublisherHelper.py", import.meta.url)),
    async (command, arguments_) => {
      commands.push({ command, arguments_ });
      return true;
    },
  );

  assert.deepEqual(await publisher.readiness(), { ready: true });
  assert.equal(commands[0]?.command, "rpicam-vid");
  assert.deepEqual(commands[0]?.arguments_, ["--version"]);
  assert.equal(commands[1]?.command, "python3");
  assert.deepEqual(commands[1]?.arguments_, ["-c", buildGStreamerProbe()]);
  assert.equal(commands[2]?.command, "rpicam-vid");
  assert.ok(commands[2]?.arguments_.includes("--low-latency"));
  assert.ok(commands[2]?.arguments_.includes("15"));
  assert.equal(commands[3]?.command, "rpicam-vid");
  assert.ok(commands[3]?.arguments_.includes("--low-latency"));
  assert.ok(commands[3]?.arguments_.includes("30"));
  assert.equal(commands[4]?.command, "rpicam-vid");
  assert.ok(commands[4]?.arguments_.includes("1920"));
  assert.ok(commands[4]?.arguments_.includes("1080"));
  assert.equal(commands[5]?.command, "rpicam-vid");
  assert.ok(commands[5]?.arguments_.includes("640"));
  assert.ok(commands[5]?.arguments_.includes("58"));
  assert.deepEqual(
    publisher.descriptor.profiles.map(profile => profile.id),
    ["720p15", "720p30", "1080p30", "480p58"],
  );
});

test("Pi WHIP publisher falls back when the camera rejects low-latency encoding", async () => {
  const commands: string[][] = [];
  const publisher = new RpicamWhipPublisher(
    new PiCameraActivityCoordinator(),
    fileURLToPath(new URL("./rpicamWhipPublisherHelper.py", import.meta.url)),
    async (command, arguments_) => {
      commands.push([...arguments_]);
      return command !== "rpicam-vid" || !arguments_.includes("--low-latency");
    },
  );

  assert.deepEqual(await publisher.readiness(), { ready: true });
  assert.ok(commands.some(arguments_ => arguments_.includes("--low-latency")));
  assert.ok(commands.some(arguments_ => arguments_.includes("--framerate")
    && !arguments_.includes("--low-latency")
    && !arguments_.includes("--libav-video-codec-opts")));
  assert.deepEqual(
    publisher.descriptor.profiles.map(profile => profile.id),
    ["720p15", "720p30", "1080p30", "480p58"],
  );
});

test("Pi WHIP publisher withholds only the optional profile whose exact camera probe fails", async () => {
  const publisher = new RpicamWhipPublisher(
    new PiCameraActivityCoordinator(),
    fileURLToPath(new URL("./rpicamWhipPublisherHelper.py", import.meta.url)),
    async (command, arguments_) => command !== "rpicam-vid"
      || !(arguments_.includes("1280") && arguments_.includes("720") && arguments_.includes("30")),
  );

  assert.deepEqual(await publisher.readiness(), { ready: true });
  assert.deepEqual(
    publisher.descriptor.profiles.map(profile => profile.id),
    ["720p15", "1080p30", "480p58"],
  );
});

test("Pi WHIP publisher selects one version-specific GStreamer adapter", () => {
  const probe = buildGStreamerProbe();

  assert.match(probe, /whipclientsink.*version >= \(1, 24, 0, 0\)/);
  assert.match(probe, /rtph264pay.*rtprtxsend.*whipsink.*version\[:2\] == \(1, 22\)/);
  assert.match(probe, /require_version\('GstWebRTC', '1\.0'\).*version\[:2\] == \(1, 22\)/);
  assert.ok(probe.indexOf("whipclientsink") < probe.indexOf("whipsink"));
});

test("Pi WHIP helper timestamps access units and instruments Bookworm's internal RTP repair", () => {
  const helper = readFileSync(
    fileURLToPath(new URL("./rpicamWhipPublisherHelper.py", import.meta.url)),
    "utf8",
  );

  assert.match(helper, /Gst\.ElementFactory\.make\("appsrc", "source"\)/);
  assert.match(helper, /source\.set_property\("is-live", True\)/);
  assert.match(helper, /source\.set_property\("format", Gst\.Format\.TIME\)/);
  assert.match(helper, /source\.set_property\("block", True\)/);
  assert.match(helper, /source\.set_property\("do-timestamp", False\)/);
  assert.match(helper, /payload = os\.read\(0, 65536\)/);
  assert.match(helper, /source\.emit\("push-buffer", buffer\)/);
  assert.match(helper, /video\/x-h264,stream-format=byte-stream,alignment=au,framerate=/);
  assert.match(helper, /source_pad = parsed_caps\.get_static_pad\("src"\)/);
  assert.match(helper, /H264_VCL_NAL_TYPES = frozenset\(\(1, 2, 3, 4, 5, 19, 20, 21\)\)/);
  assert.match(helper, /nal_type = payload\[nal_header_index\] & 0x1F/);
  assert.match(helper, /has_vcl = buffer_has_h264_vcl\(gst, buffer\) if has_header_flag else True/);
  assert.match(helper, /is_header_only = has_header_flag and has_vcl is False/);
  assert.match(helper, /gst\.util_uint64_scale\(frame_number, gst\.SECOND, frame_rate\)/);
  assert.match(helper, /gst\.util_uint64_scale\(frame_number \+ 1, gst\.SECOND, frame_rate\)/);
  assert.match(helper, /buffer\.pts = frame_start/);
  assert.match(helper, /buffer\.dts = frame_start/);
  assert.match(helper, /buffer\.duration = 0 if is_header_only else frame_end - frame_start/);
  assert.match(helper, /buffer\.has_flags\(gst\.BufferFlags\.HEADER\)/);
  assert.match(helper, /frame_number \+= 1/);
  assert.match(helper, /source_pad\.add_probe\(gst\.PadProbeType\.BUFFER, apply_timestamp\)/);
  assert.ok(
    helper.indexOf("parser.link(parsed_caps)")
      < helper.indexOf("timestamp_access_units(Gst, parsed_caps, frame_rate)"),
  );
  assert.match(helper, /sink\.set_property\("do-retransmission", True\)/);
  assert.doesNotMatch(helper, /[gG]st\.ElementFactory\.make\("rtprtxqueue"/);
  assert.match(helper, /factory\.get_name\(\) != "rtprtxsend"/);
  assert.match(helper, /gst\.util_set_object_arg\(payloader, "aggregate-mode", "zero-latency"\)/);
  assert.match(helper, /element\.set_property\("max-size-time", 2000\)/);
  assert.match(helper, /sink\.get_by_name\("whip-webrtcbin"\)/);
  assert.match(helper, /rtpbin = webrtcbin\.get_by_name\("rtpbin"\)/);
  assert.match(helper, /rtpbin\.set_property\("rtcp-sync-send-time", False\)/);
  assert.match(helper, /rtpbin\.get_property\("rtcp-sync-send-time"\) is False/);
  assert.match(helper, /webrtcbin\.connect\("on-new-transceiver", configure_transceiver\)/);
  assert.match(helper, /webrtcbin\.connect\("deep-element-added", configure_retransmission_sender\)/);
  assert.match(helper, /transceiver\.set_property\("do-nack", True\)/);
  assert.match(helper, /get_property\("num-rtx-requests"\)/);
  assert.match(helper, /get_property\("num-rtx-packets"\)/);
  assert.match(helper, /h264_nack_is_enabled/);
  assert.match(helper, /return h264_nack_is_enabled\(description\.sdp\.as_text\(\)\)/);
  assert.match(helper, /get_property\("local-description"\)/);
  assert.match(helper, /get_property\("remote-description"\)/);
  assert.match(helper, /gi\.require_version\("GstWebRTC", "1\.0"\)/);
  assert.match(helper, /from gi\.repository import GstWebRTC/);
  assert.match(helper, /except \(AttributeError, TypeError\):\s+return None/);
  assert.match(
    helper,
    /def description_h264_nack_state\(description\):[\s\S]*?description\.sdp\.as_text\(\)[\s\S]*?def h264_bytestream_has_vcl/,
  );
  assert.doesNotMatch(helper, /\("a=rtcp-fb:96", "a=rtcp-fb:\*"\)/);
  assert.match(helper, /rtp_repair offered=/);
  assert.match(helper, /rtp_retransmission requests=/);
  assert.match(helper, /h264_access_units buffers=/);
  assert.match(helper, /source_pad = payloader\.get_static_pad\("src"\)/);
});

test("Pi WHIP publisher accepts only consistent H.264 access-unit diagnostics", () => {
  assert.deepEqual(parseH264AccessUnitStatus("h264_access_units buffers=450 frames=225 headers=225"), {
    phase: "h264_access_units",
    buffers: 450,
    frames: 225,
    headers: 225,
  });
  assert.equal(parseH264AccessUnitStatus("h264_access_units buffers=10 frames=9 headers=2"), undefined);
  assert.equal(parseH264AccessUnitStatus("h264_access_units buffers=-1 frames=0 headers=0"), undefined);
  assert.equal(
    parseH264AccessUnitStatus("h264_access_units buffers=999999999999999999999 frames=0 headers=0"),
    undefined,
  );
});

test("Pi WHIP publisher accepts only bounded RTP repair capability diagnostics", () => {
  assert.deepEqual(parseRtpRepairCapabilityStatus("rtp_repair offered=1 negotiated=1 senders=1"), {
    phase: "rtp_repair_capability",
    offered: true,
    negotiated: true,
    senders: 1,
  });
  assert.deepEqual(parseRtpRepairCapabilityStatus("rtp_repair offered=1 negotiated=0 senders=0"), {
    phase: "rtp_repair_capability",
    offered: true,
    negotiated: false,
    senders: 0,
  });
  assert.equal(parseRtpRepairCapabilityStatus("rtp_repair offered=true negotiated=1 senders=1"), undefined);
  assert.equal(parseRtpRepairCapabilityStatus("rtp_repair offered=1 negotiated=1 senders=-1"), undefined);
  assert.equal(
    parseRtpRepairCapabilityStatus("rtp_repair offered=1 negotiated=1 senders=999999999999999999999"),
    undefined,
  );
});

test("Pi WHIP publisher accepts only bounded RTP repair diagnostics", () => {
  assert.deepEqual(parseRtpRetransmissionStatus("rtp_retransmission requests=42 fulfilled=40"), {
    phase: "rtp_retransmission",
    requests: 42,
    fulfilledRequests: 40,
  });
  assert.equal(parseRtpRetransmissionStatus("rtp_retransmission requests=-1 fulfilled=0"), undefined);
  assert.equal(parseRtpRetransmissionStatus("rtp_retransmission requests=1 fulfilled=secret"), undefined);
  assert.equal(
    parseRtpRetransmissionStatus("rtp_retransmission requests=999999999999999999999 fulfilled=0"),
    undefined,
  );
});

test("Pi WHIP publisher classifies a missing GStreamer element without starting the camera", async () => {
  const publisher = new RpicamWhipPublisher(
    new PiCameraActivityCoordinator(),
    fileURLToPath(new URL("./rpicamWhipPublisherHelper.py", import.meta.url)),
    async command => command === "rpicam-vid",
  );

  assert.deepEqual(await publisher.readiness(), {
    ready: false,
    failureCode: "realtime_media_dependency_missing",
  });
  await assert.rejects(
    publisher.start({
      sessionId: "11111111-1111-4111-8111-111111111111",
      revision: 1,
      sourceId: "pi-camera",
      profile: {
        id: "720p15",
        kind: "video",
        width: 1280,
        height: 720,
        framesPerSecond: 15,
        codec: "h264",
        bitrateBps: 2_000_000,
      },
      grant: {
        mode: "whip",
        endpoint: "https://media.invalid/whip",
        bearerToken: "not-used-by-this-test",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
      leaseExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    }, new AbortController().signal),
    (error: unknown) => error instanceof PiRealtimeMediaPublisherError
      && error.code === "realtime_media_dependency_missing",
  );
});
