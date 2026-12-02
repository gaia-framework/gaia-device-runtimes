import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { GpioOutputDriver } from "./GpioOutputDriver.js";

interface GpiodHelperDriverOptions {
  chip: string;
  lines?: number[];
  outputLines?: number[];
  inputLines?: number[];
  helperPath?: string;
  pythonExecutable?: string;
  startupTimeoutMs?: number;
}

interface PendingRequest {
  resolve: (value?: unknown) => void;
  reject: (error: Error) => void;
}

export class GpiodHelperDriver implements GpioOutputDriver {
  private readonly chip: string;
  private readonly outputLines: number[];
  private readonly inputLines: number[];
  private readonly helperPath: string;
  private readonly pythonExecutable: string;
  private readonly startupTimeoutMs: number;
  private process?: ChildProcessWithoutNullStreams;
  private requestId = 0;
  private readonly pending = new Map<string, PendingRequest>();
  private readyResolve?: () => void;
  private readyReject?: (error: Error) => void;
  private ready = false;
  private disposed = false;
  private stderr = "";

  constructor(options: GpiodHelperDriverOptions) {
    this.chip = options.chip;
    this.outputLines = [...new Set(options.outputLines ?? options.lines ?? [])];
    this.inputLines = [...new Set(options.inputLines ?? [])];
    this.helperPath = options.helperPath ?? defaultHelperPath();
    this.pythonExecutable = options.pythonExecutable ?? process.env.PYTHON ?? "python3";
    this.startupTimeoutMs = options.startupTimeoutMs
      ?? Number(process.env.GAIA_PI_GPIOD_STARTUP_TIMEOUT_MS ?? 15_000);

    if (!Number.isFinite(this.startupTimeoutMs) || this.startupTimeoutMs <= 0) {
      throw new Error("GPIO helper startup timeout must be a positive number of milliseconds.");
    }
  }

  async initialize(): Promise<void> {
    if (this.disposed) throw new Error("GPIO helper disposed.");

    if (this.ready) return;

    if (this.process) throw new Error("GPIO helper is already starting.");

    if (this.outputLines.length === 0 && this.inputLines.length === 0) {
      throw new Error("GPIO helper requires at least one output or input line.");
    }

    if (!fs.existsSync(this.helperPath)) {
      throw new Error(`GPIO helper script was not found at ${this.helperPath}. Set GAIA_PI_GPIOD_HELPER_PATH if it lives elsewhere.`);
    }

    const args = [
      this.helperPath,
      "--chip",
      this.chip,
      ...this.outputLines.flatMap(line => ["--line", String(line)]),
      ...this.inputLines.flatMap(line => ["--input-line", String(line)]),
    ];

    const child = spawn(this.pythonExecutable, args, {
      cwd: process.cwd(),
      stdio: ["pipe", "pipe", "pipe"],
    });

    this.process = child;
    this.stderr = "";

    child.stderr.on("data", chunk => {
      this.stderr += chunk.toString();

      if (this.stderr.length > 4_096) {
        this.stderr = this.stderr.slice(-4_096);
      }
    });

    const reader = readline.createInterface({ input: child.stdout });

    reader.on("line", line => this.handleLine(line));
    child.once("error", error => {
      if (this.process === child) this.failAll(new Error(`GPIO helper failed to start: ${error.message}`));
    });
    child.stdin.on("error", error => {
      if (this.process === child) this.failAll(new Error(`GPIO helper input failed: ${error.message}`));
    });
    child.once("exit", (code, signal) => {
      reader.close();

      if (this.process !== child) return;

      this.process = undefined;

      const reason = signal ? `signal ${signal}` : `code ${code}`;
      const error = new Error(`GPIO helper exited unexpectedly (${reason}). ${this.stderr}`.trim());

      if (!this.disposed) this.failAll(error);
    });

    let startupTimer: ReturnType<typeof setTimeout> | undefined;

    try {
      await new Promise<void>((resolve, reject) => {
        this.readyResolve = resolve;
        this.readyReject = reject;
        startupTimer = setTimeout(() => {
          this.failAll(new Error(`GPIO helper startup timed out after ${this.startupTimeoutMs}ms.`));
        }, this.startupTimeoutMs);
      });
    } catch (error) {
      reader.close();

      if (this.process === child) this.process = undefined;

      terminateHelper(child);

      throw error;
    } finally {
      clearTimeout(startupTimer);
    }
  }

  async setOutput(line: number, value: boolean): Promise<void> {
    await this.send({ command: "set", line, value });
  }

  async readInput(line: number): Promise<boolean> {
    const response = await this.send({ command: "read", line });

    if (!response || typeof response !== "object" || typeof (response as { value?: unknown }).value !== "boolean") {
      throw new Error("GPIO helper returned an invalid input value.");
    }

    return (response as { value: boolean }).value;
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;

    try {
      const child = this.process;

      if (child && !child.killed) {
        await this.send({ command: "close" }, 1_000).catch(() => undefined);

        terminateHelper(child);
      }
    } finally {
      this.disposed = true;
      this.failAll(new Error("GPIO helper disposed."));
      this.process = undefined;
    }
  }

  private handleLine(line: string): void {
    let message: any;

    try {
      message = JSON.parse(line);
    } catch {
      return;
    }

    if (!message || typeof message !== "object") return;

    if (message.type === "ready") {
      this.ready = true;
      this.readyResolve?.();
      this.readyResolve = undefined;
      this.readyReject = undefined;

      return;
    }

    if (typeof message.id !== "string") return;

    const pending = this.pending.get(message.id);

    if (!pending) return;

    this.pending.delete(message.id);

    if (message.ok === true) {
      pending.resolve(message);
    } else {
      pending.reject(new Error(String(message.error ?? "GPIO helper command failed.")));
    }
  }

  private async send(payload: Record<string, unknown>, timeoutMs = 5_000): Promise<unknown> {
    const child = this.process;

    if (!child || !this.ready || this.disposed) {
      throw new Error("GPIO helper is not running.");
    }

    const id = String(++this.requestId);
    const message = { id, ...payload };

    return await new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`GPIO helper command timed out: ${String(payload.command)}`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: value => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: error => {
          clearTimeout(timer);
          reject(error);
        },
      });

      child.stdin.write(`${JSON.stringify(message)}\n`, error => {
        if (error) {
          clearTimeout(timer);
          this.pending.delete(id);
          reject(error);
        }
      });
    });
  }

  private failAll(error: Error): void {
    this.ready = false;
    this.readyReject?.(error);
    this.readyResolve = undefined;
    this.readyReject = undefined;

    for (const [, pending] of this.pending) {
      pending.reject(error);
    }

    this.pending.clear();
  }
}

function defaultHelperPath(): string {
  return process.env.GAIA_PI_GPIOD_HELPER_PATH
    ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "pi-gpiod-helper.py");
}

function terminateHelper(child: ChildProcessWithoutNullStreams): void {
  if (child.exitCode !== null || child.signalCode !== null) return;

  child.kill("SIGTERM");

  const force = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }, 1_000);

  force.unref();
  child.once("exit", () => clearTimeout(force));
}
