import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { connectAsync } from "mqtt";
import {
  buildConnectedDeviceMqttTopics,
  decodeControlMessage,
  encodeControlMessage,
  type ConnectedDeviceControlMessage,
  type DeviceCommandControlMessage,
  type DeviceCommandResultControlMessage,
} from "@gaia-framework/connected-device-protocol";
import type { LocalAgentCapabilitySnapshot } from "@gaia-framework/local-agent";
import { startPiRuntime } from "@gaia-framework/raspberry-pi-runtime";
import { RaspberryPiHardware } from "../../../packages/raspberry-pi-runtime/dist/hardware/RaspberryPiHardware.js";
import { startMosquittoBroker } from "../../support/mosquittoBroker.ts";

test("Pi runtime delivers commands and events over authenticated TLS MQTT 5", { timeout: 180_000 }, async t => {
  const cleanup: Array<() => void | Promise<void>> = [];

  t.after(async () => {
    const failures: unknown[] = [];

    for (const close of cleanup.reverse()) {
      try {
        await close();
      } catch (error) {
        failures.push(error);
      }
    }

    if (failures.length > 0) throw new AggregateError(failures, "MQTT fixture cleanup failed");
  });

  const broker = await startMosquittoBroker();

  cleanup.push(() => broker.close());

  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "gaia-pi-mqtt-"));
  const server = http.createServer((request, response) => {
    request.resume();
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ sessionId: "mqtt-integration-session" }));
  });

  cleanup.push(async () => {
    server.closeAllConnections();

    await new Promise<void>(resolve => server.close(() => resolve()));
    await fs.rm(directory, { recursive: true, force: true });
  });

  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));

  const address = server.address();

  assert.ok(address && typeof address !== "string");

  const authentication = { ca: broker.certificate, username: broker.username, password: broker.password };

  await t.test("rejects an invalid broker password", async () => {
    await assert.rejects(connectAsync(broker.url, {
      ...authentication,
      password: "incorrect-fixture-password",
      protocolVersion: 5,
      reconnectPeriod: 0,
      connectTimeout: 3_000,
    }), /not authorized|bad user name or password/i);
  });

  const deviceId = randomUUID();
  const topics = buildConnectedDeviceMqttTopics("gaia/test", deviceId);
  const gateway = await connectAsync(broker.url, {
    ...authentication, protocolVersion: 5, reconnectPeriod: 100, connectTimeout: 3_000,
  });

  cleanup.push(() => gateway.endAsync(true));

  const messages: ConnectedDeviceControlMessage[] = [];
  const errors: unknown[] = [];
  const snapshots: LocalAgentCapabilitySnapshot[] = [];
  const publish = (topic: string, message: ConnectedDeviceControlMessage) =>
    gateway.publishAsync(topic, Buffer.from(encodeControlMessage(message)), { qos: 1 });

  gateway.on("error", error => errors.push(error));
  gateway.on("message", (_topic, bytes) => {
    void handleMessage(bytes).catch(error => errors.push(error));
  });

  async function handleMessage(bytes: Buffer): Promise<void> {
    const message = decodeControlMessage(bytes);

    messages.push(message);

    if (message.type === "hello") {
      snapshots.push(message.payload as unknown as LocalAgentCapabilitySnapshot);

      await publish(topics.downControl, {
        type: "capability_acceptance", messageId: randomUUID(), sentAt: new Date().toISOString(),
        payload: {
          kind: "registered", deviceId, eventAcknowledgments: true,
          features: ["device_event_ack", "command_deduplication", "command_cancellation_ack"],
        },
      });
    } else if (message.type === "device_event") {
      await publish(topics.downEventAcknowledgments, {
        type: "device_event_ack", messageId: randomUUID(), sentAt: new Date().toISOString(),
        payload: { sourceEventId: message.payload.sourceEventId, status: "accepted" },
      });
    }
  }

  await gateway.subscribeAsync(`gaia/test/devices/${deviceId}/up/#`, { qos: 1 });

  let motion = false;
  let lightExecutions = 0;
  let disposed = false;
  let reads = 0;
  const hardware = new RaspberryPiHardware({
    lightLine: 17,
    motionLine: 18,
    gpioDriver: {
      initialize: () => Promise.resolve(),
      dispose: () => { disposed = true; return Promise.resolve(); },
      setOutput: (_line, on) => {
        if (on) lightExecutions++;
        return Promise.resolve();
      },
      readInput: () => {
        reads++;

        return Promise.resolve(motion);
      },
    },
  });
  const runtime = await startPiRuntime({
    backendApiUrl: `http://127.0.0.1:${address.port}/api/v1`,
    deviceId,
    deviceKey: "fixture-only-management-key",
    rootDir: directory,
    transport: "mqtt",
    mqtt: {
      brokerUrl: broker.url, protocolVersion: 5, clientId: `pi-${deviceId}`,
      topicRoot: "gaia/test", username: broker.username, password: broker.password,
      caCertificate: broker.certificate,
    },
    hardware,
    motionPollIntervalMs: 20,
    temperatureEventIntervalMs: 20,
    eventDeliveryStorageDirectory: path.join(directory, "events"),
    commandJournalStorageDirectory: path.join(directory, "commands"),
  });

  cleanup.push(async () => {
    runtime.stop();

    await waitFor(() => disposed);
  });

  await waitFor(() => snapshots.length > 0);

  const lightCommand = command("lights_turn_on", { zone: "bench" });

  await t.test("advertises truthful capabilities and rejects unavailable temperature", async () => {
    assert.ok(snapshots[0].actionAvailability?.some(item =>
      item.action === "sensor_read_temperature" && item.reason === "temperature_driver_unconfigured"));
    assert.equal(snapshots[0].supportedEvents?.includes("sensor.temperature.reading"), false);

    const unavailable = command("sensor_read_temperature", {});

    await publish(topics.downCommands, unavailable);
    await waitFor(() => results(unavailable).length > 0);

    assert.equal(results(unavailable)[0].payload.success, false);
    assert.match(String(results(unavailable)[0].payload.error), /temperature_driver_unconfigured/);
  });

  await t.test("executes a light command once and returns a receipt and result", async () => {
    await publish(topics.downCommands, lightCommand);
    await waitFor(() => results(lightCommand).length > 0);

    assert.equal(results(lightCommand)[0].payload.success, true);
    assert.ok(messages.some(message => message.type === "command_receipt"
      && message.payload.commandId === lightCommand.payload.commandId));
    assert.equal(lightExecutions, 1);
  });

  await t.test("delivers detected and cleared motion events", async () => {
    motion = true;

    await waitFor(() => events("sensor.motion.detected").length > 0);

    motion = false;

    await waitFor(() => events("sensor.motion.cleared").length > 0);
    await waitFor(() => pendingEventIds().length === 0);

    assert.equal(events("sensor.temperature.reading").length, 0);
  });

  await t.test("re-registers after broker restart and does not replay completed work", async () => {
    const registrations = snapshots.length;
    const detectedEventIds = new Set(events("sensor.motion.detected").map(message => message.payload.sourceEventId));

    await broker.stop();

    motion = true;

    const previousReads = reads;

    await waitFor(() => reads > previousReads + 2);

    const queuedEventIds = pendingEventIds();

    assert.ok(queuedEventIds.length > 0, "motion produced offline must enter the durable outbox");

    await broker.restart();
    await waitFor(() => gateway.connected);
    await gateway.subscribeAsync(`gaia/test/devices/${deviceId}/up/#`, { qos: 1 });
    await waitFor(() => snapshots.length > registrations && events("sensor.motion.detected")
      .some(message => !detectedEventIds.has(message.payload.sourceEventId)));
    await waitFor(() => pendingEventIds().length === 0);

    assert.ok(events("sensor.motion.detected").some(message =>
      queuedEventIds.includes(message.payload.sourceEventId)), "the original queued event must reach the gateway");

    const resultCount = results(lightCommand).length;

    await publish(topics.downCommands, { ...lightCommand, messageId: randomUUID() });
    await waitFor(() => results(lightCommand).length > resultCount);

    assert.equal(results(lightCommand).at(-1)?.payload.success, true);
    assert.equal(lightExecutions, 1, "a redelivered completed command must not operate GPIO again");
  });

  await t.test("stops sensor polling and publishes offline presence", async () => {
    const offlineMessages = () => messages.filter(message => message.type === "presence" && message.payload.state === "offline").length;
    const previousOfflineMessages = offlineMessages();

    runtime.stop();

    await waitFor(() => disposed && offlineMessages() > previousOfflineMessages);

    const stoppedReads = reads;

    await delay(100);

    assert.equal(reads, stoppedReads);
  });

  // A broker outage can emit connection errors; protocol/fixture errors must still fail.
  assert.ok(errors.every(error => error instanceof Error
    && "code" in error && ["ECONNREFUSED", "ECONNRESET"].includes(String(error.code))),
  "Unexpected MQTT fixture error");

  function results(sent: DeviceCommandControlMessage): DeviceCommandResultControlMessage[] {
    return messages.filter((message): message is DeviceCommandResultControlMessage =>
      message.type === "command_result" && message.payload.commandId === sent.payload.commandId);
  }

  function events(name: string) {
    return messages.filter((message): message is Extract<ConnectedDeviceControlMessage, { type: "device_event" }> =>
      message.type === "device_event" && message.payload.event === name);
  }

  function pendingEventIds(): string[] {
    return readdirSync(path.join(directory, "events"))
      .filter(name => name.endsWith(".json"))
      .map(name => name.slice(0, -5));
  }
});

function command(action: string, arguments_: Record<string, string>): DeviceCommandControlMessage {
  return {
    type: "command", messageId: randomUUID(), sentAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    payload: {
      commandId: randomUUID(), action, arguments: arguments_,
      commandHash: createHash("sha256").update(JSON.stringify([action, arguments_])).digest("hex"),
    },
  };
}

async function waitFor(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 15_000;

  while (!condition()) {
    assert.ok(Date.now() < deadline, "Timed out waiting for MQTT integration");

    await delay(20);
  }
}
