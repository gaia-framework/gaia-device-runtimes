import { ArduinoSerialClient, FakeSerialTransport } from "@gaia-framework/device-runtime-core";
import type { ArduinoSerialTransport } from "@gaia-framework/device-runtime-core";
import { NodeSerialTransport } from "@gaia-framework/device-runtime-core/node-serial";
import { PiArduinoController } from "./PiArduinoController.js";

export function createPiArduinoControllerFromEnv(): PiArduinoController | undefined {
  if (!readBoolean("GAIA_PI_ARDUINO_ENABLED")) {
    return undefined;
  }

  const serialPort = process.env.GAIA_PI_ARDUINO_SERIAL_PORT?.trim();
  if (!serialPort) {
    throw new Error("Pi Arduino controller requires GAIA_PI_ARDUINO_SERIAL_PORT when GAIA_PI_ARDUINO_ENABLED=true.");
  }

  return new PiArduinoController({
    createSerialClient: () => new ArduinoSerialClient({
      transport: createTransport(serialPort),
      commandTimeoutMs: readPositiveInteger("GAIA_PI_ARDUINO_COMMAND_TIMEOUT_MS"),
      connectTimeoutMs: readPositiveInteger("GAIA_PI_ARDUINO_CONNECT_TIMEOUT_MS"),
    }),
    healthCheckIntervalMs: readPositiveInteger("GAIA_PI_ARDUINO_HEALTH_INTERVAL_MS") ?? 5_000,
    reconnectEnabled: readBoolean("GAIA_PI_ARDUINO_RECONNECT_ENABLED", true),
    reconnectIntervalMs: readPositiveInteger("GAIA_PI_ARDUINO_RECONNECT_INTERVAL_MS") ?? 5_000,
    required: readBoolean("GAIA_PI_ARDUINO_REQUIRED"),
  });
}

function createTransport(serialPort: string): ArduinoSerialTransport {
  if (serialPort.toUpperCase() === "FAKE") {
    return createFakePiArduinoTransport();
  }

  return new NodeSerialTransport({
    path: serialPort,
    baudRate: readPositiveInteger("GAIA_PI_ARDUINO_SERIAL_BAUD") ?? 115_200,
  });
}

function createFakePiArduinoTransport(): FakeSerialTransport {
  return new FakeSerialTransport((line, transport) => {
    const message = JSON.parse(line);
    if (message.type === "hello") {
      transport.emitLine({
        type: "hello",
        device: "arduino_uno_r4_wifi",
        name: "Smoke Arduino Controller",
        firmwareVersion: "smoke",
        actions: [
          {
            action: "arduino_ping",
            capability: "arduino",
            capabilityLabel: "Arduino",
            label: "Ping",
            kind: "sensor",
          },
          {
            action: "led_set_state",
            capability: "led",
            capabilityLabel: "LED",
            label: "Set built-in LED",
            kind: "actuator",
            parameters: [
              {
                name: "on",
                label: "On",
                type: "boolean",
                required: true,
              },
            ],
          },
        ],
        events: [
          {
            event: "arduino.button.pressed",
            capability: "arduino",
            capabilityLabel: "Arduino",
            label: "Arduino button pressed",
          },
        ],
      });
      return;
    }

    if (message.action === "arduino_ping") {
      transport.emitLine({ id: message.id, success: true, payload: { ok: true, source: "fake-arduino" } });
      return;
    }

    if (message.action === "led_set_state") {
      transport.emitLine({
        id: message.id,
        success: true,
        payload: {
          on: Boolean(message.payload?.on),
          source: "fake-arduino-led",
        },
      });
    }
  });
}

function readBoolean(name: string, defaultValue = false): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  if (!raw) return defaultValue;
  return raw === "true" || raw === "1" || raw === "yes" || raw === "on";
}

function readPositiveInteger(name: string): number | undefined {
  const raw = process.env[name];
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : undefined;
}
