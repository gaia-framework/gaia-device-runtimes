import { execFile as execFileCb } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { CameraCaptureOptions, CameraCaptureResult, PiCamera } from "./PiCamera.js";
import { requirePiCameraDimension } from "./cameraDimensions.js";
import { PiCameraActivityCoordinator } from "./PiCameraActivityCoordinator.js";

const execFile = promisify(execFileCb);

export class RpicamStillCamera implements PiCamera {
  private readonly outputDir: string;

  constructor(options: {
    outputDir?: string;
    activityCoordinator?: PiCameraActivityCoordinator;
    capture?: (arguments_: string[], timeout: number) => Promise<void>;
  } = {}) {
    this.outputDir = options.outputDir ?? process.env.GAIA_PI_CAMERA_OUTPUT_DIR?.trim() ?? path.join(os.tmpdir(), "gaia-camera");
    this.activityCoordinator = options.activityCoordinator;
    this.capture = options.capture ?? (async (arguments_, timeout) => {
      await execFile("rpicam-still", arguments_, { timeout });
    });
  }

  private readonly activityCoordinator?: PiCameraActivityCoordinator;
  private readonly capture: (arguments_: string[], timeout: number) => Promise<void>;

  async initialize(): Promise<void> {
    await fs.mkdir(this.outputDir, { recursive: true, mode: 0o700 });
  }

  async dispose(): Promise<void> {
    return;
  }

  async captureImage(options: CameraCaptureOptions = {}): Promise<CameraCaptureResult> {
    this.activityCoordinator?.assertSnapshotAvailable();

    await fs.mkdir(this.outputDir, { recursive: true, mode: 0o700 });

    const width = requirePiCameraDimension(options.width, "width");
    const height = requirePiCameraDimension(options.height, "height");
    const timeoutMs = integerOrDefault(options.timeoutMs, 1000);
    const outputPath = path.join(this.outputDir, `gaia-snapshot-${randomUUID()}.jpg`);

    try {
      await this.capture([
        "--output",
        outputPath,
        "--width",
        String(width),
        "--height",
        String(height),
        "--timeout",
        String(timeoutMs),
        "--nopreview",
      ], Math.max(timeoutMs + 10_000, 15_000));

      const buffer = await fs.readFile(outputPath);

      return {
        buffer,
        mimeType: "image/jpeg",
        fileSize: buffer.length,
        width,
        height,
        source: "rpicam-still",
      };
    } finally {
      await fs.unlink(outputPath).catch(error => {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          console.warn("Pi camera could not remove a temporary capture file.");
        }
      });
    }
  }
}

function integerOrDefault(value: number | undefined, defaultValue: number): number {
  return Number.isFinite(value) && value! > 0 ? Math.floor(value!) : defaultValue;
}
