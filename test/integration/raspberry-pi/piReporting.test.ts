import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocketServer, type WebSocket } from "ws";
import type { LocalAgentCapabilitySnapshot } from "@gaia-framework/local-agent";
import { startPiRuntime } from "@gaia-framework/raspberry-pi-runtime";
import { RaspberryPiHardware } from "../../../packages/raspberry-pi-runtime/dist/hardware/RaspberryPiHardware.js";
import { closeTestServer } from "../../support/closeTestServer.ts";

test("Pi reports honest capabilities and ordered motion through slow reads, reconnect and stop", { timeout: 15_000 }, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "gaia-pi-reporting-"));
  const server = http.createServer((request, response) => {
    request.resume();
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(request.url?.endsWith("/verify")
      ? { access_token: "fixture-session-token" }
      : { sessionId: "reporting-fixture" }));
  });
  const sockets = new WebSocketServer({ server, path: "/local-agent" });
  const snapshots: LocalAgentCapabilitySnapshot[] = [];
  const events: string[] = [];
  const responses = new Map<string, { success: boolean; error?: string }>();
  let connection: WebSocket | undefined;
  let inFlight = 0;
  let maximumInFlight = 0;
  let reads = 0;
  let lightsOn = 0;
  let runtime: Awaited<ReturnType<typeof startPiRuntime>> | undefined;

  sockets.on("connection", socket => {
    connection = socket;
    socket.on("message", raw => {
      const message = JSON.parse(raw.toString());

      if (message.type === "local_agent_hello") {
        snapshots.push(message.payload);
        socket.send(JSON.stringify({
          type: "local_agent_device_registered",
          payload: { deviceId: "reporting-fixture", protocol: { version: 1, eventAcknowledgments: true, features: ["device_event_ack"] } },
        }));
      } else if (message.type === "device_event") {
        events.push(message.event);
        socket.send(JSON.stringify({
          type: "device_event_ack",
          payload: { sourceEventId: message.sourceEventId, status: "accepted" },
        }));
      } else if (typeof message.id === "string") {
        responses.set(message.id, message);
      }
    });
  });

  t.after(async () => {
    runtime?.stop();

    await delay(50);
    await closeTestServer(server, sockets);
    await fs.rm(directory, { recursive: true, force: true });
  });

  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));

  const address = server.address();

  assert.ok(address && typeof address !== "string");

  const hardware = new RaspberryPiHardware({
    lightLine: 17,
    motionLine: 18,
    gpioDriver: {
      initialize: async () => undefined,
      dispose: async () => undefined,
      setOutput: async (_line, on) => {
        if (on) lightsOn++;
      },
      readInput: async () => {
        inFlight++;
        maximumInFlight = Math.max(maximumInFlight, inFlight);

        const current = reads++;

        try {
          await delay(35);

          if (current === 1) throw new Error("fixture GPIO read failure");

          return Math.floor(current / 2) % 2 === 1;
        } finally {
          inFlight--;
        }
      },
    },
  });

  runtime = await startPiRuntime({
    backendApiUrl: `http://127.0.0.1:${address.port}/api/v1`,
    backendWsUrl: `ws://127.0.0.1:${address.port}/local-agent`,
    deviceKey: "fixture-only-device-key",
    hardware,
    motionPollIntervalMs: 5,
    temperatureEventIntervalMs: 5,
    eventDeliveryStorageDirectory: directory,
    motionLightAutomation: { enabled: true, zone: "bench", offDelayMs: 0 },
  });

  await waitFor(() => snapshots.length === 1 && events.includes("sensor.motion.cleared"));

  const snapshot = snapshots[0];

  assert.deepEqual(events.filter(event => event.startsWith("sensor.motion.")).slice(0, 2),
    ["sensor.motion.detected", "sensor.motion.cleared"]);
  assert.ok(snapshot.supportedActions?.includes("sensor_read_temperature"), "preserve known action descriptors");
  const actions = snapshot.supportedActions ?? [];
  for (let i = 1; i < actions.length; i++) {
    assert.ok(actions[i - 1] <= actions[i], "capability order must be independent of the host locale");
  }
  assert.ok(snapshot.actionAvailability?.some(item => item.action === "sensor_read_temperature" && item.status === "unavailable"));
  assert.ok(snapshot.actionAvailability?.some(item => item.action === "servo_set_angle" && item.status === "unavailable"));
  assert.equal(snapshot.supportedEvents?.includes("sensor.temperature.reading"), false);
  assert.ok(lightsOn > 0, "local light automation executes before any manual light command");

  connection!.send(JSON.stringify({ id: "unsupported-temperature", action: "sensor_read_temperature", payload: {} }));
  connection!.send(JSON.stringify({ id: "working-light", action: "lights_turn_on", payload: { zone: "bench" } }));

  await waitFor(() => responses.size === 2);

  assert.equal(responses.get("unsupported-temperature")?.success, false);
  assert.equal(responses.get("working-light")?.success, true);
  assert.equal(maximumInFlight, 1, "slow reads never overlap");

  const beforeReconnect = events.length;

  connection!.close();

  await waitFor(() => snapshots.length === 2 && events.length > beforeReconnect);

  assert.ok(snapshots[1].actionAvailability?.some(item => item.action === "sensor_read_temperature" && item.status === "unavailable"));
  assert.equal(events.includes("sensor.temperature.reading"), false);

  runtime.stop();

  await delay(80);

  const readsAfterStop = reads;
  const eventsAfterStop = events.length;

  await delay(80);

  assert.equal(reads, readsAfterStop);
  assert.equal(events.length, eventsAfterStop);
  assert.equal(inFlight, 0);
});

async function waitFor(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 8_000;

  while (!condition()) {
    assert.ok(Date.now() < deadline, "Timed out waiting for the reporting fixture");

    await delay(10);
  }
}
