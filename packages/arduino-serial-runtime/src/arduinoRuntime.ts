import type { DeviceRuntimeDefinition } from "@gaia-framework/local-agent/device-runtime-cli";
import { startArduinoRuntime } from "./startArduinoRuntime.js";

export const arduinoRuntime: DeviceRuntimeDefinition = {
  displayName: "Arduino",
  defaultDeviceKind: "arduino_serial_controller",
  defaultDeviceName: "Workbench Arduino Controller",
  defaultLabel: "Workbench Arduino Controller device runtime",
  start: async (options) => startArduinoRuntime({
    backendApiUrl: options.backendApiUrl,
    backendWsUrl: options.backendWsUrl,
    deviceKey: options.deviceKey,
    deviceId: options.deviceId,
    deviceName: options.deviceName,
    label: options.label,
    rootDir: options.rootDir,
    onDeviceRegistered: options.onDeviceRegistered,
    serialPort: process.env.GAIA_ARDUINO_SERIAL_PORT,
    baudRate: readPositiveInteger("GAIA_ARDUINO_SERIAL_BAUD") ?? 115_200,
    commandTimeoutMs: readPositiveInteger("GAIA_ARDUINO_SERIAL_COMMAND_TIMEOUT_MS") ?? 5_000,
    connectTimeoutMs: readPositiveInteger("GAIA_ARDUINO_SERIAL_CONNECT_TIMEOUT_MS") ?? 5_000,
  }),
  startWithDevelopmentAuth: async (options) => startArduinoRuntime({
    backendApiUrl: options.backendApiUrl,
    backendWsUrl: options.backendWsUrl,
    apiAccessKey: options.apiAccessKey,
    deviceName: options.deviceName,
    label: options.label,
    rootDir: options.rootDir,
    serialPort: process.env.GAIA_ARDUINO_SERIAL_PORT,
    baudRate: readPositiveInteger("GAIA_ARDUINO_SERIAL_BAUD") ?? 115_200,
    commandTimeoutMs: readPositiveInteger("GAIA_ARDUINO_SERIAL_COMMAND_TIMEOUT_MS") ?? 5_000,
    connectTimeoutMs: readPositiveInteger("GAIA_ARDUINO_SERIAL_CONNECT_TIMEOUT_MS") ?? 5_000,
  }),
};

function readPositiveInteger(name: string): number | undefined {
  const raw = process.env[name];
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : undefined;
}
