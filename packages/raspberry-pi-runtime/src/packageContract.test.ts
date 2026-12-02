import assert from "node:assert/strict";
import test from "node:test";
import {
  PI_CAMERA_CAPTURE_DIMENSIONS,
  piRuntime,
  raspberryPiRuntime,
  startPiRuntime,
  startRaspberryPiRuntime,
} from "./index.js";

test("preserves the Raspberry Pi runtime public contract", () => {
  assert.equal(raspberryPiRuntime, piRuntime);
  assert.equal(startRaspberryPiRuntime, startPiRuntime);
  assert.equal(piRuntime.displayName, "Raspberry Pi hardware");
  assert.equal(piRuntime.defaultDeviceKind, "raspberry_pi");
  assert.equal(piRuntime.defaultDeviceName, "Raspberry Pi hardware");
  assert.equal(piRuntime.defaultLabel, "Raspberry Pi hardware device runtime");
  assert.deepEqual(piRuntime.supportedTransports, ["local_agent_websocket", "mqtt"]);
  assert.deepEqual(PI_CAMERA_CAPTURE_DIMENSIONS, {
    minimumWidth: 320,
    maximumWidth: 4056,
    defaultWidth: 1280,
    minimumHeight: 240,
    maximumHeight: 3040,
    defaultHeight: 720,
  });
});
