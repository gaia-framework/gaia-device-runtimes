import type { DeviceRuntimeDefinition } from "@gaia-framework/local-agent/device-runtime-cli";
import { linuxRuntimeDefinition } from "@gaia-framework/local-agent/linux-runtime";
import { arduinoSerialRuntime } from "@gaia-framework/arduino-serial-runtime";
import { raspberryPiRuntime } from "@gaia-framework/raspberry-pi-runtime";

export const deviceRuntimes: Record<string, DeviceRuntimeDefinition> = {
  arduino: arduinoSerialRuntime,
  linux: linuxRuntimeDefinition,
  pi: raspberryPiRuntime,
};
