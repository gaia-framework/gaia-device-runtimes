import assert from "node:assert/strict";
import test from "node:test";
import {
  arduinoRuntime,
  arduinoSerialRuntime,
  startArduinoRuntime,
  startArduinoSerialRuntime,
} from "./index.js";

test("preserves the Arduino serial runtime public contract", () => {
  assert.equal(arduinoSerialRuntime, arduinoRuntime);
  assert.equal(startArduinoSerialRuntime, startArduinoRuntime);
  assert.equal(arduinoRuntime.displayName, "Arduino");
  assert.equal(arduinoRuntime.defaultDeviceKind, "arduino_serial_controller");
  assert.equal(arduinoRuntime.defaultDeviceName, "Workbench Arduino Controller");
  assert.equal(arduinoRuntime.defaultLabel, "Workbench Arduino Controller device runtime");
});
