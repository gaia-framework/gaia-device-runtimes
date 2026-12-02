import { ActionExecutorCore } from "@gaia-framework/action-executor-core";
import { PiHardware } from "../hardware/PiHardware.js";
import { getNumber, getString } from "./payloads.js";

export function registerLightsActions(core: ActionExecutorCore, hardware: PiHardware): void {
  core.registerCapability({
    capability: "lights",
    capabilityLabel: "Lights",
    actions: [
      {
        action: "lights_turn_on",
        label: "Turn on",
        kind: "actuator",
        parameters: [
          {
            name: "zone",
            label: "Zone",
            type: "string",
            defaultValue: "default",
            advanced: true,
          },
        ],
        handler: async (payload, context) => {
          const zone = getString(payload, "zone", "default");
          const result = await hardware.turnLightOn(zone);
          console.info(`Pi device runtime lights: ${zone} on brightness=${result.brightness}`);
          context.sendResp({ id: context.messageId, action: context.action, success: true, payload: result });
        },
      },
      {
        action: "lights_turn_off",
        label: "Turn off",
        kind: "actuator",
        parameters: [
          {
            name: "zone",
            label: "Zone",
            type: "string",
            defaultValue: "default",
            advanced: true,
          },
        ],
        handler: async (payload, context) => {
          const zone = getString(payload, "zone", "default");
          const result = await hardware.turnLightOff(zone);
          console.info(`Pi device runtime lights: ${zone} off brightness=${result.brightness}`);
          context.sendResp({ id: context.messageId, action: context.action, success: true, payload: result });
        },
      },
      {
        action: "lights_set_brightness",
        label: "Set brightness",
        kind: "actuator",
        parameters: [
          {
            name: "brightness",
            label: "Brightness",
            type: "integer",
            required: true,
            min: 0,
            max: 100,
            step: 1,
            unit: "%",
            defaultValue: 100,
          },
          {
            name: "zone",
            label: "Zone",
            type: "string",
            defaultValue: "default",
            advanced: true,
          },
        ],
        handler: async (payload, context) => {
          const zone = getString(payload, "zone", "default");
          const brightness = getNumber(payload, "brightness", 100);
          const result = await hardware.setLightBrightness(zone, brightness);
          console.info(`Pi device runtime lights: ${zone} brightness=${result.brightness}`);
          context.sendResp({ id: context.messageId, action: context.action, success: true, payload: result });
        },
      },
    ],
  });
}
