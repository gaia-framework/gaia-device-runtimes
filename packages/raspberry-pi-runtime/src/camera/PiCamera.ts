export interface CameraCaptureOptions {
  width?: number;
  height?: number;
  timeoutMs?: number;
  reason?: string;
}

export interface CameraCaptureResult {
  buffer: Buffer;
  mimeType: "image/jpeg" | "image/png";
  fileSize: number;
  width?: number;
  height?: number;
  source: string;
}

export interface PiCamera {
  initialize(): Promise<void>;
  dispose(): Promise<void>;
  captureImage(options?: CameraCaptureOptions): Promise<CameraCaptureResult>;
}
