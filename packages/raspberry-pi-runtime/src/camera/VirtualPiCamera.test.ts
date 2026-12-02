import assert from "node:assert/strict";
import test from "node:test";
import { VirtualPiCamera } from "./VirtualPiCamera.js";

test("virtual Pi camera produces a bounded deterministic payload for artifact acceptance", async () => {
  const camera = new VirtualPiCamera({ payloadBytes: 40_000 });

  const capture = await camera.captureImage({ width: 640, height: 480 });

  assert.equal(capture.buffer.length, 40_000);
  assert.equal(capture.fileSize, 40_000);
  assert.equal(capture.mimeType, "image/png");
  assert.equal(capture.width, 640);
  assert.equal(capture.height, 480);
});

test("virtual Pi camera rejects artifact payloads beyond the connected-device media bound", () => {
  assert.throws(
    () => new VirtualPiCamera({ payloadBytes: 5 * 1024 * 1024 + 1 }),
    /payload must be between/,
  );
});
