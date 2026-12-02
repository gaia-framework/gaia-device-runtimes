import { ActionExecutorCore } from "@gaia-framework/action-executor-core";
import { PiHardware } from "../hardware/PiHardware.js";
import { getNumber } from "./payloads.js";

export function registerServoActions(core: ActionExecutorCore, hardware: PiHardware): void {
  core.registerCapability({
    capability: "servo",
    capabilityLabel: "Servo",
    actions: [
      {
        action: "servo_set_angle",
        label: "Set angle",
        kind: "actuator",
        parameters: [
          {
            name: "angle",
            label: "Angle",
            type: "integer",
            required: true,
            min: 0,
            max: 180,
            step: 1,
            defaultValue: 90,
          },
          {
            name: "channel",
            label: "Channel",
            type: "integer",
            min: 0,
            step: 1,
            defaultValue: 0,
            advanced: true,
          },
        ],
        handler: async (payload, context) => {
          const channel = Math.trunc(getNumber(payload, "channel", 0));
          const angle = getNumber(payload, "angle", 90);
          const result = await hardware.setServoAngle(channel, angle);
          console.info(`Pi device runtime servo: channel=${result.channel} angle=${result.angle}`);
          context.sendResp({ id: context.messageId, action: context.action, success: true, payload: result });
        },
      },
    ],
  });
}
