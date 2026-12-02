import { ActionExecutorCore } from "@gaia-framework/action-executor-core";
import { PiHardware } from "../hardware/PiHardware.js";
import { registerLightsActions } from "./lightsActions.js";
import { registerSensorActions } from "./sensorActions.js";
import { registerServoActions } from "./servoActions.js";
import { registerCameraActions } from "./cameraActions.js";
import { PiCamera } from "../camera/PiCamera.js";
import type { PiArduinoController } from "../arduino/PiArduinoController.js";
import { registerArduinoBackedActions } from "./arduinoActions.js";

export function registerPiActions(
  core: ActionExecutorCore,
  hardware: PiHardware,
  camera?: PiCamera,
  arduino?: PiArduinoController,
): void {
  registerLightsActions(core, hardware);
  registerSensorActions(core, hardware);
  registerServoActions(core, hardware);
  registerCameraActions(core, camera);
  registerArduinoBackedActions(core, arduino);
}
