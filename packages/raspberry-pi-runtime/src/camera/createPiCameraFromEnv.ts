import fs from "node:fs";
import { PiCamera } from "./PiCamera.js";
import { RpicamStillCamera } from "./RpicamStillCamera.js";
import { VirtualPiCamera } from "./VirtualPiCamera.js";
import { PiCameraActivityCoordinator } from "./PiCameraActivityCoordinator.js";

export function createPiCameraFromEnv(activityCoordinator?: PiCameraActivityCoordinator): PiCamera | undefined {
  if (!readBoolean("GAIA_PI_CAMERA_ENABLED")) {
    return undefined;
  }

  const hardwareMode = process.env.GAIA_PI_HARDWARE?.trim().toLowerCase();
  if (hardwareMode === "virtual") {
    console.info("Pi device runtime using virtual camera.");
    return new VirtualPiCamera({ payloadBytes: readVirtualPayloadBytes() });
  }

  if (process.platform === "linux" && isRaspberryPi()) {
    console.info("Pi device runtime using rpicam-still camera.");
    return new RpicamStillCamera({ activityCoordinator });
  }

  if (hardwareMode === "real") {
    console.info("Pi device runtime using rpicam-still camera (GAIA_PI_HARDWARE=real).");
    return new RpicamStillCamera({ activityCoordinator });
  }

  console.info("Pi device runtime using virtual camera (non-Raspberry Pi host detected).");
  return new VirtualPiCamera({ payloadBytes: readVirtualPayloadBytes() });
}

function isRaspberryPi(): boolean {
  try {
    const model = fs.readFileSync("/proc/device-tree/model", "utf8").replaceAll("\0", "").toLowerCase();
    return model.includes("raspberry pi");
  } catch {
    return false;
  }
}

function readBoolean(name: string): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  return raw === "true" || raw === "1" || raw === "yes" || raw === "on";
}

function readVirtualPayloadBytes(): number | undefined {
  const raw = process.env.GAIA_PI_VIRTUAL_CAMERA_BYTES?.trim();
  if (!raw) return undefined;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error("GAIA_PI_VIRTUAL_CAMERA_BYTES must be a positive integer");
  }
  return parsed;
}
