import { ActionContext, ActionExecutorCore } from "@gaia-framework/action-executor-core";
import type { PiArduinoController } from "../arduino/PiArduinoController.js";

export function registerArduinoBackedActions(core: ActionExecutorCore, arduino?: PiArduinoController): void {
  if (!arduino) {
    return;
  }

  core.registerAction("arduino_ping", async (payload, context) => {
    await sendArduinoResult(arduino, "arduino_ping", payload, context);
  }, {
    capability: "arduino",
    capabilityLabel: "Arduino",
    label: "Ping Arduino",
    kind: "sensor",
  });

  core.registerAction("arduino_led_set_state", async (payload, context) => {
    await sendArduinoResult(arduino, "arduino_led_set_state", payload, context);
  }, {
    capability: "arduino",
    capabilityLabel: "Arduino",
    label: "Set Arduino built-in LED",
    kind: "actuator",
    parameters: [
      {
        name: "on",
        label: "On",
        type: "boolean",
        required: true,
      },
    ],
  });
}

async function sendArduinoResult(
  arduino: PiArduinoController,
  action: string,
  payload: unknown,
  context: ActionContext,
): Promise<void> {
  try {
    const result = await arduino.invokeAction(action, payload);
    context.sendResp({
      id: context.messageId,
      action: context.action,
      success: true,
      payload: result,
    });
  } catch (error) {
    context.sendResp({
      id: context.messageId,
      action: context.action,
      success: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
