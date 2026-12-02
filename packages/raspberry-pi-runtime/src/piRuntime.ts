import type { DeviceRuntimeDefinition } from "@gaia-framework/local-agent/device-runtime-cli";
import { getDeviceRuntimeCredentialPath } from "@gaia-framework/local-agent/device-runtime-cli";
import os from "node:os";
import path from "node:path";
import { PI_CAMERA_CAPTURE_DIMENSIONS } from "./camera/cameraDimensions.js";
import { startPiRuntime } from "./startPiRuntime.js";

export const piRuntime: DeviceRuntimeDefinition = {
  displayName: "Raspberry Pi hardware",
  defaultDeviceKind: "raspberry_pi",
  defaultDeviceName: "Raspberry Pi hardware",
  defaultLabel: "Raspberry Pi hardware device runtime",
  supportedTransports: ["local_agent_websocket", "mqtt"],
  start: async (options) => startPiRuntime({
    backendApiUrl: options.backendApiUrl,
    backendWsUrl: options.backendWsUrl,
    deviceKey: options.deviceKey,
    deviceId: options.deviceId,
    deviceName: options.deviceName,
    label: options.label,
    transport: options.transport,
    mqtt: options.credential.mqtt,
    rootDir: options.rootDir,
    onDeviceRegistered: options.onDeviceRegistered,
    eventDeliveryStorageDirectory: getEventDeliveryStorageDirectory(options.instance, options.configDir),
    commandJournalStorageDirectory: getCommandJournalStorageDirectory(options.instance, options.configDir),
    artifactDeliveryStorageDirectory: getArtifactDeliveryStorageDirectory(options.instance, options.configDir),
    realtimeMediaJournalStorageDirectory: getRealtimeMediaJournalStorageDirectory(options.instance, options.configDir),
    temperatureEventIntervalMs: readTemperatureEventInterval(),
    motionPollIntervalMs: readMotionPollInterval(),
    motionLightAutomation: readMotionLightAutomation(),
    motionCameraAutomation: readMotionCameraAutomation(),
  }),
  startWithDevelopmentAuth: async (options) => startPiRuntime({
    backendApiUrl: options.backendApiUrl,
    backendWsUrl: options.backendWsUrl,
    apiAccessKey: options.apiAccessKey,
    deviceName: options.deviceName,
    label: options.label,
    rootDir: options.rootDir,
    eventDeliveryStorageDirectory: getEventDeliveryStorageDirectory(options.instance, options.configDir),
    artifactDeliveryStorageDirectory: getArtifactDeliveryStorageDirectory(options.instance, options.configDir),
    realtimeMediaJournalStorageDirectory: getRealtimeMediaJournalStorageDirectory(options.instance, options.configDir),
    temperatureEventIntervalMs: readTemperatureEventInterval(),
    motionPollIntervalMs: readMotionPollInterval(),
    motionLightAutomation: readMotionLightAutomation(),
    motionCameraAutomation: readMotionCameraAutomation(),
  }),
};

function getEventDeliveryStorageDirectory(instance: string, configDir?: string): string {
  if (process.env.GAIA_PI_HARDWARE?.trim().toLowerCase() === "virtual") {
    return path.join(os.tmpdir(), "gaia-virtual-pi-events", instance);
  }
  const credentialPath = getDeviceRuntimeCredentialPath("pi", configDir, instance);
  return path.join(path.dirname(credentialPath), `${instance}.events`);
}

function getCommandJournalStorageDirectory(instance: string, configDir?: string): string {
  const credentialPath = getDeviceRuntimeCredentialPath("pi", configDir, instance);
  return path.join(path.dirname(credentialPath), `${instance}.commands`);
}

function getArtifactDeliveryStorageDirectory(instance: string, configDir?: string): string {
  if (process.env.GAIA_PI_HARDWARE?.trim().toLowerCase() === "virtual") {
    return path.join(os.tmpdir(), "gaia-virtual-pi-artifacts", instance);
  }
  const credentialPath = getDeviceRuntimeCredentialPath("pi", configDir, instance);
  return path.join(path.dirname(credentialPath), `${instance}.artifacts`);
}

function getRealtimeMediaJournalStorageDirectory(instance: string, configDir?: string): string {
  if (process.env.GAIA_PI_HARDWARE?.trim().toLowerCase() === "virtual") {
    return path.join(os.tmpdir(), "gaia-virtual-pi-realtime-media", instance);
  }
  const credentialPath = getDeviceRuntimeCredentialPath("pi", configDir, instance);
  return path.join(path.dirname(credentialPath), `${instance}.realtime-media`);
}

function readTemperatureEventInterval(): number | undefined {
  const raw = process.env.GAIA_PI_TEMPERATURE_EVENT_INTERVAL_MS;
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function readMotionPollInterval(): number | undefined {
  const raw = process.env.GAIA_PI_MOTION_POLL_INTERVAL_MS;
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function readMotionLightAutomation(): { enabled: boolean; zone: string; offDelayMs: number } {
  return {
    enabled: readBoolean("GAIA_PI_MOTION_LIGHT_ENABLED"),
    zone: process.env.GAIA_PI_MOTION_LIGHT_ZONE?.trim() || "motion",
    offDelayMs: readNonNegativeInteger("GAIA_PI_MOTION_LIGHT_OFF_DELAY_MS") ?? 0,
  };
}

function readMotionCameraAutomation(): {
  enabled: boolean;
  uploadEnabled: boolean;
  width: number;
  height: number;
  timeoutMs: number;
  cooldownMs: number;
} {
  return {
    enabled: readBoolean("GAIA_PI_MOTION_CAMERA_ENABLED"),
    uploadEnabled: readBoolean("GAIA_PI_CAMERA_UPLOAD_ENABLED"),
    width: readPositiveInteger("GAIA_PI_CAMERA_WIDTH") ?? PI_CAMERA_CAPTURE_DIMENSIONS.defaultWidth,
    height: readPositiveInteger("GAIA_PI_CAMERA_HEIGHT") ?? PI_CAMERA_CAPTURE_DIMENSIONS.defaultHeight,
    timeoutMs: readPositiveInteger("GAIA_PI_CAMERA_TIMEOUT_MS") ?? 1000,
    cooldownMs: readNonNegativeInteger("GAIA_PI_MOTION_CAMERA_COOLDOWN_MS") ?? 10_000,
  };
}

function readBoolean(name: string): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  return raw === "true" || raw === "1" || raw === "yes" || raw === "on";
}

function readNonNegativeInteger(name: string): number | undefined {
  const raw = process.env[name];
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function readPositiveInteger(name: string): number | undefined {
  const raw = process.env[name];
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : undefined;
}
