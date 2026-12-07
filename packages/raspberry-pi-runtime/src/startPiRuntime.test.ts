import assert from "node:assert/strict";
import test from "node:test";
import type { RealtimeMediaRuntimeSource } from "@gaia-framework/local-agent";
import { createPiEventDescriptors, resolvePiRealtimeMediaSetup } from "./startPiRuntime.js";
import { RaspberryPiHardware } from "./hardware/RaspberryPiHardware.js";

function createRealtimeSource(ready: boolean): RealtimeMediaRuntimeSource & {
  readiness(): Promise<{ ready: true } | { ready: false; failureCode: "realtime_media_dependency_missing" }>;
} {
  return {
    descriptor: {
      sourceId: "pi-camera",
      kinds: ["video"],
      publisherModes: ["whip"],
      profiles: [
        { id: "720p15", kind: "video", codec: "h264", width: 1280, height: 720, framesPerSecond: 15 },
        { id: "720p30", kind: "video", codec: "h264", width: 1280, height: 720, framesPerSecond: 30 },
        { id: "1080p30", kind: "video", codec: "h264", width: 1920, height: 1080, framesPerSecond: 30 },
        { id: "480p58", kind: "video", codec: "h264", width: 640, height: 480, framesPerSecond: 58 },
      ],
    },
    readiness: async () => ready
      ? { ready: true }
      : { ready: false, failureCode: "realtime_media_dependency_missing" },
    start: async () => {
      throw new Error("not used");
    },
  };
}

test("Pi event descriptors apply the selected reconnect-safe delivery policies", () => {
  const descriptors = createPiEventDescriptors(true, [{
    event: "arduino.button.pressed",
    capability: "button",
    capabilityLabel: "Button",
    label: "Button pressed",
  }]);
  const deliveryByEvent = new Map(descriptors.map(descriptor => [descriptor.event, descriptor.delivery]));

  assert.equal(descriptors.find(descriptor => descriptor.event === "sensor.temperature.reading")?.label,
    "Temperature reading (stream key: bench)");

  assert.deepEqual(deliveryByEvent.get("sensor.temperature.reading"), {
    mode: "latest_state",
    maximumAgeMs: 120_000,
  });
  assert.deepEqual(deliveryByEvent.get("device.component.status"), {
    mode: "latest_state",
    maximumAgeMs: 300_000,
  });
  assert.deepEqual(deliveryByEvent.get("sensor.motion.detected"), {
    mode: "durable_event",
    maximumAgeMs: 120_000,
  });
  assert.deepEqual(deliveryByEvent.get("sensor.motion.cleared"), {
    mode: "durable_event",
    maximumAgeMs: 120_000,
  });
  assert.deepEqual(deliveryByEvent.get("sensor.camera.snapshot"), {
    mode: "durable_event",
    maximumAgeMs: 600_000,
  });
  assert.deepEqual(deliveryByEvent.get("sensor.camera.error"), {
    mode: "durable_event",
    maximumAgeMs: 600_000,
  });
  assert.deepEqual(deliveryByEvent.get("arduino.button.pressed"), {
    mode: "durable_event",
    maximumAgeMs: 300_000,
  });
});

test("Pi event descriptors omit camera policies when the camera is unavailable", () => {
  const events = createPiEventDescriptors(false).map(descriptor => descriptor.event);

  assert.equal(events.includes("sensor.camera.snapshot"), false);
  assert.equal(events.includes("sensor.camera.error"), false);
});

test("unavailable real sensors do not advertise synthetic event streams", t => {
  const hardware = new RaspberryPiHardware();

  t.mock.method(hardware, "isMotionSensorAvailable", () => false);

  const events = createPiEventDescriptors(false, [], hardware.getActionAvailability()).map(item => item.event);

  assert.deepEqual(events, ["device.component.status"]);
});

test("Pi runtime advertises a ready WHIP source and component", async () => {
  const setup = await resolvePiRealtimeMediaSetup(undefined, createRealtimeSource(true));

  assert.equal(setup.sources.length, 1);
  assert.equal(setup.sources[0]?.descriptor.sourceId, "pi-camera");
  assert.equal(setup.component?.status, "online");
  assert.deepEqual(setup.component?.details, {
    publisherMode: "whip",
    profiles: "720p15,720p30,1080p30,480p58",
  });
});

test("Pi runtime reports missing WHIP dependencies without advertising an unusable source", async () => {
  const setup = await resolvePiRealtimeMediaSetup(undefined, createRealtimeSource(false));

  assert.equal(setup.sources.length, 0);
  assert.equal(setup.failureCode, "realtime_media_dependency_missing");
  assert.equal(setup.component?.status, "degraded");
  assert.deepEqual(setup.component?.details, {
    publisherMode: "whip",
    reason: "realtime_media_dependency_missing",
  });
});
