import assert from "node:assert/strict";
import test from "node:test";
import { ActionExecutorCore } from "@gaia-framework/action-executor-core";
import { registerPiActions } from "../actions/registerPiActions.js";
import { RaspberryPiHardware } from "./RaspberryPiHardware.js";
import { VirtualPiHardware } from "./VirtualPiHardware.js";
import type { GpioOutputDriver } from "./GpioOutputDriver.js";

test("real GPIO keeps on/off and motion working but rejects unimplemented drivers", async () => {
  const outputs: Array<[number, boolean]> = [];
  const driver: GpioOutputDriver = {
    initialize: async () => undefined,
    dispose: async () => undefined,
    setOutput: async (line, value) => {
      outputs.push([line, value]);
    },
    readInput: async () => true,
  };
  const hardware = new RaspberryPiHardware({ gpioDriver: driver, lightLine: 17, motionLine: 18 });

  await hardware.initialize();

  assert.equal((await hardware.turnLightOn("bench")).on, true);
  assert.equal((await hardware.turnLightOff("bench")).on, false);
  assert.equal((await hardware.readMotion("pir")).motion, true);
  assert.deepEqual(outputs, [[17, false], [17, true], [17, false]]);

  const core = new ActionExecutorCore();

  registerPiActions(core, hardware);

  for (const [action, reason] of [
    ["sensor_read_temperature", "temperature_driver_unconfigured"],
    ["servo_set_angle", "servo_driver_unconfigured"],
    ["lights_set_brightness", "brightness_driver_unconfigured"],
  ]) {
    const responses: Array<{ success: boolean; error?: string }> = [];

    await core.handleMessage({ id: action, action, payload: {} }, {
      env: {},
      sendResp: response => {
        responses.push(response);
      },
    });

    assert.equal(responses.length, 1);
    assert.equal(responses[0].success, false);
    assert.match(String(responses[0].error), new RegExp(reason));
    assert.ok(hardware.getActionAvailability().some(item => item.action === action && item.status === "unavailable"));
  }

  assert.equal(outputs.length, 3, "unsupported dimming must not change the GPIO output");

  await hardware.dispose();

  assert.deepEqual(outputs.at(-1), [17, false]);
});

test("unconfigured motion is unavailable while virtual hardware remains deterministic", async t => {
  const previousPin = process.env.GAIA_PI_MOTION_PIN;

  delete process.env.GAIA_PI_MOTION_PIN;

  t.after(() => {
    if (previousPin === undefined) delete process.env.GAIA_PI_MOTION_PIN;
    else process.env.GAIA_PI_MOTION_PIN = previousPin;
  });

  const hardware = new RaspberryPiHardware({
    gpioDriver: {
      initialize: async () => undefined,
      dispose: async () => undefined,
      setOutput: async () => undefined,
      readInput: async () => {
        throw new Error("must not read an unconfigured pin");
      },
    },
  });

  assert.equal(hardware.isMotionSensorAvailable(), false);

  await assert.rejects(hardware.readMotion("pir"), /motion_sensor_unconfigured/);

  assert.ok(hardware.getActionAvailability().some(item => item.action === "sensor_read_motion"));

  const virtual = new VirtualPiHardware();

  assert.equal((await virtual.readTemperature("bench")).celsius, 22.4);
  assert.equal((await virtual.setServoAngle(1, 45)).angle, 45);
  assert.equal((await virtual.setLightBrightness("bench", 50)).brightness, 50);
});

test("failed GPIO initialization releases the partially started driver", async () => {
  let disposed = 0;
  const hardware = new RaspberryPiHardware({
    gpioDriver: {
      initialize: async () => undefined,
      dispose: async () => {
        disposed++;
      },
      setOutput: async () => {
        throw new Error("output failed");
      },
      readInput: async () => false,
    },
  });

  await assert.rejects(hardware.initialize(), /output failed/);

  assert.equal(disposed, 1);
});
