import {
  startSerialHostBridgeRuntime,
} from "@gaia-framework/device-runtime-core";
import type { ArduinoSerialTransport } from "@gaia-framework/device-runtime-core";
import { NodeSerialTransport } from "@gaia-framework/device-runtime-core/node-serial";
import type { LocalAgentService } from "@gaia-framework/local-agent";

export interface StartArduinoRuntimeOptions {
  backendApiUrl: string;
  backendWsUrl?: string;
  apiAccessKey?: string;
  deviceKey?: string;
  deviceId?: string;
  deviceName?: string;
  label?: string;
  rootDir?: string;
  serialPort?: string;
  baudRate?: number;
  commandTimeoutMs?: number;
  connectTimeoutMs?: number;
  transport?: ArduinoSerialTransport;
  onDeviceRegistered?: (deviceId: string) => void | Promise<void>;
}

export async function startArduinoRuntime(options: StartArduinoRuntimeOptions): Promise<LocalAgentService> {
  return startSerialHostBridgeRuntime({
    backendApiUrl: options.backendApiUrl,
    backendWsUrl: options.backendWsUrl,
    apiAccessKey: options.apiAccessKey,
    deviceKey: options.deviceKey,
    deviceId: options.deviceId,
    rootDir: options.rootDir,
    deviceName: options.deviceName ?? "Workbench Arduino Controller",
    deviceKind: "arduino_serial_controller",
    label: options.label ?? "Workbench Arduino Controller device runtime",
    serialPort: options.serialPort,
    baudRate: options.baudRate,
    commandTimeoutMs: options.commandTimeoutMs,
    connectTimeoutMs: options.connectTimeoutMs,
    transport: options.transport,
    createTransport: (serialPort, baudRate) => createNodeTransport(serialPort, baudRate),
    onDeviceRegistered: options.onDeviceRegistered,
    logPrefix: "Arduino device runtime",
  });
}

function createNodeTransport(serialPort: string, baudRate: number): ArduinoSerialTransport {
  return new NodeSerialTransport({
    path: serialPort,
    baudRate,
  });
}
