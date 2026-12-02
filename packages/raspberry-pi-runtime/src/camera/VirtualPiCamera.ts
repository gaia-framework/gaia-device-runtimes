import { CameraCaptureOptions, CameraCaptureResult, PiCamera } from "./PiCamera.js";

const ONE_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=",
  "base64",
);

const MAXIMUM_VIRTUAL_CAMERA_BYTES = 5 * 1024 * 1024;

export interface VirtualPiCameraOptions {
  readonly payloadBytes?: number;
}

export class VirtualPiCamera implements PiCamera {
  private readonly payload: Buffer;

  constructor(options: VirtualPiCameraOptions = {}) {
    const payloadBytes = options.payloadBytes ?? ONE_PIXEL_PNG.length;
    if (!Number.isSafeInteger(payloadBytes)
      || payloadBytes < ONE_PIXEL_PNG.length
      || payloadBytes > MAXIMUM_VIRTUAL_CAMERA_BYTES) {
      throw new Error(`Virtual Pi camera payload must be between ${ONE_PIXEL_PNG.length} and ${MAXIMUM_VIRTUAL_CAMERA_BYTES} bytes`);
    }
    this.payload = payloadBytes === ONE_PIXEL_PNG.length
      ? ONE_PIXEL_PNG
      : Buffer.concat([ONE_PIXEL_PNG, Buffer.alloc(payloadBytes - ONE_PIXEL_PNG.length)]);
  }

  async initialize(): Promise<void> {
    return;
  }

  async dispose(): Promise<void> {
    return;
  }

  async captureImage(options: CameraCaptureOptions = {}): Promise<CameraCaptureResult> {
    return {
      buffer: this.payload,
      mimeType: "image/png",
      fileSize: this.payload.length,
      width: options.width ?? 1,
      height: options.height ?? 1,
      source: "virtual-camera",
    };
  }
}
