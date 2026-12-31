import fs from "node:fs";
import os from "node:os";
import { PiHardware } from "./PiHardware.js";
import { RaspberryPiHardware } from "./RaspberryPiHardware.js";
import { VirtualPiHardware } from "./VirtualPiHardware.js";

type PiHardwareMode = "real" | "virtual" | "auto";

export function createPiHardwareFromEnv(): PiHardware {
  const mode = readHardwareMode();
  if (mode === "virtual") {
    console.info("Pi device runtime using virtual hardware (GAIA_PI_HARDWARE=virtual).");
    return new VirtualPiHardware();
  }

  if (mode === "real" || isRaspberryPi()) {
    console.info("Pi device runtime using Raspberry Pi GPIO hardware.");
    return new RaspberryPiHardware();
  }

  console.info("Pi device runtime using virtual hardware (non-Raspberry Pi host detected).");
  return new VirtualPiHardware();
}

function readHardwareMode(): PiHardwareMode {
  const raw = process.env.GAIA_PI_HARDWARE?.trim().toLowerCase();
  if (!raw) return "auto";
  if (raw === "real" || raw === "virtual" || raw === "auto") return raw;
  throw new Error("GAIA_PI_HARDWARE must be one of: auto, real, virtual.");
}

function isRaspberryPi(): boolean {
  if (process.platform !== "linux") return false;

  const modelPaths = [
    "/proc/device-tree/model",
    "/sys/firmware/devicetree/base/model",
  ];

  for (const modelPath of modelPaths) {
    try {
      const model = fs.readFileSync(modelPath, "utf8").replaceAll("\0", "").toLowerCase();
      if (model.includes("raspberry pi")) return true;
    } catch {
      // Continue to architecture fallback.
    }
  }

  return os.arch() === "arm" || os.arch() === "arm64";
}
