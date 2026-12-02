import { ActionExecutorCore } from "@gaia-framework/action-executor-core";
import { PiHardware } from "../hardware/PiHardware.js";
import { getString } from "./payloads.js";

export function registerSensorActions(core: ActionExecutorCore, hardware: PiHardware): void {
  core.registerCapability({
    capability: "temperature",
    capabilityLabel: "Temperature",
    actions: [
      {
        action: "sensor_read_temperature",
        label: "Read temperature",
        kind: "sensor",
        parameters: [
          {
            name: "sensorId",
            label: "Sensor",
            type: "string",
            defaultValue: "ambient",
            advanced: true,
          },
        ],
        handler: async (payload, context) => {
          const sensorId = getString(payload, "sensorId", "ambient");
          const result = await hardware.readTemperature(sensorId);
          console.info(`Pi device runtime sensor: ${sensorId} temperature=${result.celsius}C`);
          context.sendResp({ id: context.messageId, action: context.action, success: true, payload: result });
        },
      },
    ],
  });

  core.registerCapability({
    capability: "motion",
    capabilityLabel: "Motion",
    actions: [
      {
        action: "sensor_read_motion",
        label: "Read motion",
        kind: "sensor",
        parameters: [
          {
            name: "sensorId",
            label: "Sensor",
            type: "string",
            defaultValue: "pir",
            advanced: true,
          },
        ],
        handler: async (payload, context) => {
          const sensorId = getString(payload, "sensorId", "pir");
          const result = await hardware.readMotion(sensorId);
          console.info(`Pi device runtime sensor: ${sensorId} motion=${result.motion}`);
          context.sendResp({ id: context.messageId, action: context.action, success: true, payload: result });
        },
      },
    ],
  });
}
