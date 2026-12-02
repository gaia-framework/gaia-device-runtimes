export class PiCameraActivityCoordinator {
  private streamingSessionId?: string;

  beginStream(sessionId: string): () => void {
    if (this.streamingSessionId && this.streamingSessionId !== sessionId) {
      throw new Error("camera_busy_streaming");
    }
    this.streamingSessionId = sessionId;
    return () => {
      if (this.streamingSessionId === sessionId) this.streamingSessionId = undefined;
    };
  }

  assertSnapshotAvailable(): void {
    if (this.streamingSessionId) throw new Error("camera_busy_streaming");
  }

  isStreaming(): boolean {
    return this.streamingSessionId !== undefined;
  }
}
