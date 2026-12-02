import assert from "node:assert/strict";
import test from "node:test";
import { deviceRuntimes } from "./runtimeRegistry.js";

test("registers the reusable Linux runtime without changing existing runtimes", () => {
  assert.deepEqual(Object.keys(deviceRuntimes).sort(), ["arduino", "linux", "pi"]);
  assert.equal(deviceRuntimes.linux.defaultDeviceKind, "linux_agent");
  assert.equal(deviceRuntimes.linux.displayName, "Linux computer agent");
  assert.equal(deviceRuntimes.pi.displayName, "Raspberry Pi hardware");
  assert.equal(deviceRuntimes.pi.defaultDeviceKind, "raspberry_pi");
  assert.equal(deviceRuntimes.arduino.defaultDeviceKind, "arduino_serial_controller");
  assert.deepEqual(deviceRuntimes.pi.supportedTransports, ["local_agent_websocket", "mqtt"]);
  assert.equal(typeof deviceRuntimes.linux.validate, "function");
});
