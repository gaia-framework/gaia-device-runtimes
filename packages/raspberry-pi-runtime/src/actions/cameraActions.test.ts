import assert from "node:assert/strict";
import test from "node:test";
import { ActionExecutorCore } from "@gaia-framework/action-executor-core";
import type { CameraCaptureOptions, PiCamera } from "../camera/PiCamera.js";
import { registerCameraActions } from "./cameraActions.js";

test("camera action accepts the advertised maximum capture dimensions", async () => {
  let captured: CameraCaptureOptions | undefined;
  const core = new ActionExecutorCore();
  registerCameraActions(core, createCamera(async options => {
    captured = options;
  }));

  const response = await invokeCamera(core, { width: 4056, height: 3040 });

  assert.equal(response.success, true);
  assert.deepEqual(captured, {
    width: 4056,
    height: 3040,
    timeoutMs: 1000,
    reason: "manual",
  });
  assert.equal((response.payload as Record<string, unknown>).width, 4056);
  assert.equal((response.payload as Record<string, unknown>).height, 3040);
});

test("camera action rejects dimensions outside its advertised bounds", async () => {
  let captureCount = 0;
  const core = new ActionExecutorCore();
  registerCameraActions(core, createCamera(async () => {
    captureCount += 1;
  }));

  const response = await invokeCamera(core, { width: 4057, height: 3040 });

  assert.equal(response.success, false);
  assert.match(String(response.error), /width must be an integer between 320 and 4056/);
  assert.equal(captureCount, 0);
});

function createCamera(onCapture: (options: CameraCaptureOptions) => Promise<void>): PiCamera {
  return {
    initialize: async () => undefined,
    dispose: async () => undefined,
    captureImage: async options => {
      const resolvedOptions = options ?? {};
      await onCapture(resolvedOptions);
      return {
        buffer: Buffer.from("camera"),
        mimeType: "image/jpeg",
        fileSize: 6,
        width: resolvedOptions.width,
        height: resolvedOptions.height,
        source: "test-camera",
      };
    },
  };
}

async function invokeCamera(
  core: ActionExecutorCore,
  payload: Record<string, unknown>,
): Promise<{ success: boolean; payload?: unknown; error?: string }> {
  let response: { success: boolean; payload?: unknown; error?: string } | undefined;
  await core.handleMessage({ id: "camera-command", action: "camera_capture_image", payload }, {
    env: {},
    sendResp: result => {
      response = result;
    },
  });
  assert.ok(response);
  return response;
}
