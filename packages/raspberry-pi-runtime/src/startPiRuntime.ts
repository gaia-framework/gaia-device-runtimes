import { createHash } from "node:crypto";
import { ActionExecutorCore, type DeviceActionDescriptor } from "@gaia-framework/action-executor-core";
import {
  createLocalAgentSession,
  startLocalAgentService,
  type ConnectedDeviceActionAvailability,
  type DeviceEventDescriptor,
  type LocalAgentCapabilitySnapshot,
  type LocalAgentLifecycleEvent,
  type LocalAgentService,
  type ConnectedDeviceComponent,
  type DeviceRuntimeMqttCredential,
  type RealtimeMediaRuntimeSource,
} from "@gaia-framework/local-agent";
import { PiHardware } from "./hardware/PiHardware.js";
import { createPiHardwareFromEnv } from "./hardware/createPiHardwareFromEnv.js";
import { registerPiActions } from "./actions/registerPiActions.js";
import { PiCamera } from "./camera/PiCamera.js";
import { createPiCameraFromEnv } from "./camera/createPiCameraFromEnv.js";
import type { PiArduinoController } from "./arduino/PiArduinoController.js";
import { createPiArduinoControllerFromEnv } from "./arduino/createPiArduinoControllerFromEnv.js";
import { PiCameraActivityCoordinator } from "./camera/PiCameraActivityCoordinator.js";
import {
  RpicamWhipPublisher,
  type PiRealtimeMediaPublisherReadiness,
  type PiRealtimeMediaPublisherDiagnostic,
} from "./camera/RpicamWhipPublisher.js";

const temperatureEventSensorId = "bench";

export interface StartPiRuntimeOptions {
  backendApiUrl: string;
  backendWsUrl?: string;
  apiAccessKey?: string;
  deviceKey?: string;
  deviceId?: string;
  deviceName?: string;
  label?: string;
  rootDir?: string;
  hardware?: PiHardware;
  camera?: PiCamera;
  arduino?: PiArduinoController;
  onDeviceRegistered?: (deviceId: string) => void | Promise<void>;
  temperatureEventIntervalMs?: number;
  motionPollIntervalMs?: number;
  motionLightAutomation?: MotionLightAutomationOptions;
  motionCameraAutomation?: MotionCameraAutomationOptions;
  eventDeliveryStorageDirectory?: string;
  commandJournalStorageDirectory?: string;
  artifactDeliveryStorageDirectory?: string;
  transport?: "local_agent_websocket" | "mqtt";
  mqtt?: DeviceRuntimeMqttCredential;
  realtimeMediaSources?: RealtimeMediaRuntimeSource[];
  realtimeMediaJournalStorageDirectory?: string;
}

export interface MotionLightAutomationOptions {
  enabled: boolean;
  zone: string;
  offDelayMs: number;
}

export interface MotionCameraAutomationOptions {
  enabled: boolean;
  uploadEnabled: boolean;
  width: number;
  height: number;
  timeoutMs: number;
  cooldownMs: number;
}

export async function startPiRuntime(options: StartPiRuntimeOptions): Promise<LocalAgentService> {
  const hardware = options.hardware ?? createPiHardwareFromEnv();
  const cameraActivity = new PiCameraActivityCoordinator();
  const camera = options.camera ?? createPiCameraFromEnv(cameraActivity);
  const arduino = options.arduino ?? createPiArduinoControllerFromEnv();
  let startupCompleted = false;

  try {
    await hardware.initialize();
    await camera?.initialize();

    if (arduino) await initializeArduino(arduino);

    const core = new ActionExecutorCore();

    registerPiActions(core, hardware, camera, arduino);

    const realtimeMediaSetup = await resolvePiRealtimeMediaSetup(
      options.realtimeMediaSources,
      createRealtimePublisher(camera, cameraActivity),
    );

    if (realtimeMediaSetup.failureCode) {
      console.warn(`Pi realtime-media source unavailable (${realtimeMediaSetup.failureCode})`);
    }

    let service: LocalAgentService | undefined;
    let temperatureInterval: ReturnType<typeof setInterval> | undefined;
    let motionInterval: ReturnType<typeof setInterval> | undefined;
    let motionLightOffTimer: ReturnType<typeof setTimeout> | undefined;
    let lastMotionSnapshotAt = 0;
    let lastMotionState: boolean | undefined;
    let stoppedByPermanentFailure = false;
    let hardwareDisposed = false;
    let eventsStopped = false;
    let motionReadInFlight = false;
    let temperatureReadInFlight = false;

    const stopRuntimeEvents = () => {
      eventsStopped = true;

      if (temperatureInterval) {
        clearInterval(temperatureInterval);
        temperatureInterval = undefined;
      }

      if (motionInterval) {
        clearInterval(motionInterval);
        motionInterval = undefined;
      }

      clearMotionLightOffTimer();
    };

    const clearMotionLightOffTimer = () => {
      if (motionLightOffTimer) {
        clearTimeout(motionLightOffTimer);
        motionLightOffTimer = undefined;
      }
    };

    const stopAfterPermanentFailure = (event: LocalAgentLifecycleEvent) => {
      if (stoppedByPermanentFailure) {
        return;
      }

      stoppedByPermanentFailure = true;
      stopRuntimeEvents();
      console.warn(`Pi device runtime stopped: ${event.message}`);
      service?.stop();
      void disposeHardware();
    };

    const disposeHardware = async () => {
      if (hardwareDisposed) return;

      hardwareDisposed = true;

      await hardware.dispose().catch(error => {
        console.warn(`Pi device runtime hardware cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
      });
      await camera?.dispose().catch(error => {
        console.warn(`Pi device runtime camera cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
      });
      await arduino?.dispose().catch(error => {
        console.warn(`Pi device runtime Arduino cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
      });
    };

    const buildCapabilitySnapshot = (): LocalAgentCapabilitySnapshot => {
      const arduinoSupportedActions = new Set(arduino?.getSupportedActions() ?? []);
      const actionNames = (core as { listActions?: () => string[] }).listActions?.() ?? [];
      const supportedActions = actionNames
        .filter(action => !isPiArduinoAction(action) || arduinoSupportedActions.has(action))
        // Keep the capability snapshot stable across host locales.
        .sort((a, b) => {
          if (a === b) return 0;
          return a < b ? -1 : 1;
        });
      const supported = new Set(supportedActions);
      const actionDescriptors = ((core as { listActionDescriptors?: () => DeviceActionDescriptor[] }).listActionDescriptors?.() ?? [])
        .filter(descriptor => supported.has(descriptor.action));
      const hardwareAvailability = hardware.getActionAvailability?.() ?? [];
      const eventDescriptors = createPiEventDescriptors(Boolean(camera), arduino?.getEventDescriptors(), hardwareAvailability);
      const supportedEvents = eventDescriptors.map(descriptor => descriptor.event);

      return {
        supportedActions,
        actionDescriptors,
        actionAvailability: [...hardwareAvailability, ...(arduino?.getActionAvailability() ?? [])],
        supportedEvents,
        eventDescriptors,
        components: [
          ...(arduino?.getComponents() ?? []),
          ...(realtimeMediaSetup.component ? [realtimeMediaSetup.component] : []),
        ],
      };
    };

    const initialCapabilities = buildCapabilitySnapshot();

    service = await startLocalAgentService({
      backendApiUrl: options.backendApiUrl,
      backendWsUrl: options.backendWsUrl,
      apiAccessKey: options.apiAccessKey,
      deviceKey: options.deviceKey,
      deviceId: options.deviceId,
      rootDir: options.rootDir ?? process.cwd(),
      deviceName: options.deviceName ?? "Workbench Raspberry Pi",
      deviceKind: "raspberry_pi",
      identityMode: "standalone",
      transport: options.transport ?? "local_agent_websocket",
      physicalLink: options.transport === "mqtt" ? "mqtt" : "websocket",
      mqtt: options.mqtt ? { ...options.mqtt, deviceId: options.deviceId ?? "" } : undefined,
      ...deliveryOptions(options),
      components: initialCapabilities.components,
      core,
      supportedActions: initialCapabilities.supportedActions,
      actionDescriptors: initialCapabilities.actionDescriptors,
      actionAvailability: initialCapabilities.actionAvailability,
      supportedEvents: initialCapabilities.supportedEvents,
      eventDescriptors: initialCapabilities.eventDescriptors,
      eventDelivery: {
        storageDirectory: options.eventDeliveryStorageDirectory,
      },
      realtimeMedia: realtimeMediaSetup.sources.length
        ? { sources: realtimeMediaSetup.sources, journalStorageDirectory: options.realtimeMediaJournalStorageDirectory }
        : undefined,
      reconnect: { enabled: true },
      onDeviceRegistered: options.onDeviceRegistered,
      createSession: async () => {
        const session = await createLocalAgentSession({
          backendApiUrl: options.backendApiUrl,
          apiAccessKey: options.apiAccessKey,
          deviceKey: options.deviceKey,
          label: options.label ?? "Workbench Raspberry Pi device runtime",
        });

        return { sessionId: session.sessionId };
      },
      onLifecycleEvent: (event) => {
        if (event.severity === "warn" || event.severity === "error" || event.state === "registered") {
          console.info(`Pi device runtime lifecycle: ${event.state}/${event.reason} ${event.message}`);
        }

        if (isPermanentRuntimeFailure(event)) {
          stopAfterPermanentFailure(event);
        }
      },
    });

    arduino?.onDeviceEvent(event => {
      const emitted = service?.emitDeviceEvent({
        ...event,
        streamKey: event.streamKey ?? readEventStreamKey(event.payload, "buttonId", "button"),
      }) ?? false;

      if (!emitted) {
        console.warn(`Pi device runtime could not queue Arduino event: ${event.event}`);
      }
    });
    arduino?.onComponentStatusEvent(event => {
      const emitted = service?.emitDeviceEvent({
        ...event,
        streamKey: event.streamKey ?? readEventStreamKey(event.payload, "componentId", "component"),
      }) ?? false;

      if (!emitted) {
        console.warn(`Pi device runtime could not reconcile Arduino component status: ${event.event}`);
      }
    });
    arduino?.onCapabilitySnapshot(() => {
      const sent = service?.refreshCapabilities(buildCapabilitySnapshot()) ?? false;

      if (!sent) {
        console.warn("Pi device runtime cached Arduino capability refresh while local agent is disconnected.");
      }
    });
    arduino?.startHealthMonitor();

    const emitTemperature = async () => {
      if (eventsStopped || temperatureReadInFlight) return;

      temperatureReadInFlight = true;

      try {
        const reading = await hardware.readTemperature(temperatureEventSensorId);

        if (eventsStopped) return;

        service.emitDeviceEvent({
          event: "sensor.temperature.reading",
          streamKey: reading.sensorId,
          payload: {
            sensorId: reading.sensorId,
            celsius: reading.celsius,
            fahrenheit: reading.fahrenheit,
          },
          severity: "info",
        });
      } finally {
        temperatureReadInFlight = false;
      }
    };

    const pollMotion = async () => {
      if (eventsStopped || motionReadInFlight) return;

      motionReadInFlight = true;

      try {
        const reading = await hardware.readMotion("pir");

        if (eventsStopped) return;

        if (lastMotionState === undefined) {
          lastMotionState = reading.motion;

          if (reading.motion) {
            await applyMotionLightAutomation(reading.motion);
          }

          return;
        }

        if (lastMotionState === reading.motion) {
          return;
        }

        lastMotionState = reading.motion;

        await applyMotionLightAutomation(reading.motion);

        if (eventsStopped) return;

        if (reading.motion) {
          void captureMotionSnapshot();
        }

        service.emitDeviceEvent({
          event: reading.motion ? "sensor.motion.detected" : "sensor.motion.cleared",
          streamKey: reading.source ?? "motion",
          payload: {
            sensorId: reading.sensorId,
            motion: reading.motion,
            source: reading.source,
          },
          severity: "info",
        });
      } finally {
        motionReadInFlight = false;
      }
    };

    const captureMotionSnapshot = async () => {
      const automation = options.motionCameraAutomation;

      if (!camera || !automation?.enabled) {
        return;
      }

      const now = Date.now();

      if (automation.cooldownMs > 0 && now - lastMotionSnapshotAt < automation.cooldownMs) {
        return;
      }

      lastMotionSnapshotAt = now;

      try {
        const capture = await camera.captureImage({
          width: automation.width,
          height: automation.height,
          timeoutMs: automation.timeoutMs,
          reason: "motion",
        });

        if (eventsStopped) return;

        const receipt = service.emitDeviceEventTracked({
          event: "sensor.camera.snapshot",
          streamKey: capture.source ?? "camera",
          payload: {
            mimeType: capture.mimeType,
            fileSize: capture.fileSize,
            width: capture.width,
            height: capture.height,
            source: capture.source,
            reason: "motion",
            uploaded: false,
          },
          severity: "info",
        });

        if (!receipt.queued) throw new Error("Camera snapshot event could not be queued");

        const acknowledgment = await receipt.acknowledgment;

        if (eventsStopped) return;

        if (acknowledgment !== "accepted" && acknowledgment !== "duplicate") {
          throw new Error(`Camera snapshot event was ${acknowledgment}`);
        }

        if (automation.uploadEnabled) {
          await service.artifacts.publish({
            purpose: "camera_snapshot",
            contentType: capture.mimeType,
            data: capture.buffer,
            size: capture.fileSize,
            sha256: createHash("sha256").update(capture.buffer).digest("hex"),
            parent: { type: "event", id: receipt.sourceEventId },
          });
        }
      } catch (error) {
        if (eventsStopped) return;

        const message = error instanceof Error ? error.message : String(error);

        console.warn(`Pi device runtime camera snapshot failed: ${message}`);
        service.emitDeviceEvent({
          event: "sensor.camera.error",
          streamKey: "camera",
          payload: {
            source: "camera",
            reason: "motion",
            error: sanitizeCameraError(message),
          },
          severity: "warn",
        });
      }
    };

    const applyMotionLightAutomation = async (motion: boolean) => {
      const automation = options.motionLightAutomation;

      if (!automation?.enabled) {
        return;
      }

      try {
        if (motion) {
          clearMotionLightOffTimer();

          await hardware.turnLightOn(automation.zone);

          console.info(`Pi device runtime automation: motion detected, light on (${automation.zone})`);

          return;
        }

        if (automation.offDelayMs > 0) {
          clearMotionLightOffTimer();
          motionLightOffTimer = setTimeout(() => {
            motionLightOffTimer = undefined;
            void hardware.turnLightOff(automation.zone)
              .then(() => {
                console.info(`Pi device runtime automation: motion cleared, light off (${automation.zone})`);
              })
              .catch(error => {
                console.warn(`Pi device runtime automation failed to turn light off: ${error instanceof Error ? error.message : String(error)}`);
              });
          }, automation.offDelayMs);
          console.info(`Pi device runtime automation: motion cleared, light off scheduled in ${automation.offDelayMs}ms (${automation.zone})`);

          return;
        }

        await hardware.turnLightOff(automation.zone);

        console.info(`Pi device runtime automation: motion cleared, light off (${automation.zone})`);
      } catch (error) {
        console.warn(`Pi device runtime automation failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    };

    if (!stoppedByPermanentFailure) {
      const reportTemperature = () => {
        void emitTemperature().catch(error => {
          console.warn(`Pi device runtime temperature event failed: ${error instanceof Error ? error.message : String(error)}`);
        });
      };

      if (isPiActionAvailable(hardware.getActionAvailability?.() ?? [], "sensor_read_temperature")) {
        temperatureInterval = setInterval(reportTemperature, options.temperatureEventIntervalMs ?? 30_000);
        reportTemperature();
      }

      if (hardware.isMotionSensorAvailable()
        && isPiActionAvailable(hardware.getActionAvailability?.() ?? [], "sensor_read_motion")) {
        const reportMotion = () => {
          void pollMotion().catch(error => {
            console.warn(`Pi device runtime motion event failed: ${error instanceof Error ? error.message : String(error)}`);
          });
        };

        motionInterval = setInterval(reportMotion, options.motionPollIntervalMs ?? 500);
        reportMotion();
      }
    }

    startupCompleted = true;

    return {
      emitDeviceEvent: event => service.emitDeviceEvent(event),
      emitDeviceEventTracked: event => service.emitDeviceEventTracked(event),
      artifacts: service.artifacts,
      refreshCapabilities: snapshot => service.refreshCapabilities(snapshot),
      stop() {
        stopRuntimeEvents();
        service.stop();
        void disposeHardware();
      },
    };
  } finally {
    if (!startupCompleted) {
      await hardware.dispose().catch(error => {
        console.warn(`Pi device runtime hardware cleanup failed after startup error: ${error instanceof Error ? error.message : String(error)}`);
      });
      await camera?.dispose().catch(error => {
        console.warn(`Pi device runtime camera cleanup failed after startup error: ${error instanceof Error ? error.message : String(error)}`);
      });
      await arduino?.dispose().catch(error => {
        console.warn(`Pi device runtime Arduino cleanup failed after startup error: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
  }
}

async function initializeArduino(arduino: PiArduinoController): Promise<void> {
  try {
    await arduino.initialize();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    if (arduino.isRequired()) {
      throw new Error(`Required Pi Arduino subsystem failed to initialize: ${message}`);
    }

    console.warn(`Pi device runtime Arduino subsystem unavailable: ${message}`);
    arduino.markUnavailable(message);
  }
}

function createRealtimePublisher(camera: PiCamera | undefined, cameraActivity: PiCameraActivityCoordinator) {
  if (!camera || !readBooleanEnvironment("GAIA_PI_REALTIME_MEDIA_ENABLED")) return undefined;

  return new RpicamWhipPublisher(cameraActivity, undefined, undefined, reportMediaDiagnostic);
}

function reportMediaDiagnostic(diagnostic: PiRealtimeMediaPublisherDiagnostic): void {
  if (diagnostic.phase === "rtp_retransmission") {
    console.info(
      `Pi realtime-media RTP repair requests=${diagnostic.requests} fulfilled=${diagnostic.fulfilledRequests}`,
    );

    return;
  }

  if (diagnostic.phase === "rtp_repair_capability") {
    console.info(
      `Pi realtime-media RTP repair offered=${diagnostic.offered} `
      + `negotiated=${diagnostic.negotiated} senders=${diagnostic.senders}`,
    );

    return;
  }

  if (diagnostic.phase === "h264_access_units") {
    console.info(
      `Pi realtime-media H.264 access units buffers=${diagnostic.buffers} `
      + `frames=${diagnostic.frames} headers=${diagnostic.headers}`,
    );

    return;
  }

  const retry = diagnostic.retryDelayMs === undefined ? "" : `; retry in ${diagnostic.retryDelayMs}ms`;

  console.warn(`Pi realtime-media publisher ${diagnostic.phase} (${diagnostic.reason}${retry})`);
}

function deliveryOptions(options: StartPiRuntimeOptions) {
  return {
    commandJournal: options.transport === "mqtt" && options.commandJournalStorageDirectory
      ? { storageDirectory: options.commandJournalStorageDirectory }
      : undefined,
    artifactDelivery: options.artifactDeliveryStorageDirectory
      ? { storageDirectory: options.artifactDeliveryStorageDirectory }
      : undefined,
  };
}

interface ReadinessCapableRealtimeMediaSource extends RealtimeMediaRuntimeSource {
  readiness(): Promise<PiRealtimeMediaPublisherReadiness>;
}

export interface PiRealtimeMediaSetup {
  sources: RealtimeMediaRuntimeSource[];
  component?: ConnectedDeviceComponent;
  failureCode?: string;
}

export async function resolvePiRealtimeMediaSetup(
  explicitSources: readonly RealtimeMediaRuntimeSource[] | undefined,
  publisher: ReadinessCapableRealtimeMediaSource | undefined,
): Promise<PiRealtimeMediaSetup> {
  if (explicitSources?.length) return { sources: [...explicitSources] };

  if (!publisher) return { sources: [] };

  const readiness = await publisher.readiness();
  const commonComponent = {
    id: "pi-camera-realtime",
    type: "camera",
    label: "Pi camera realtime publisher",
    role: "realtime_media_publisher",
  } as const;

  if (!readiness.ready) {
    return {
      sources: [],
      failureCode: readiness.failureCode,
      component: {
        ...commonComponent,
        status: "degraded",
        details: { publisherMode: "whip", reason: readiness.failureCode },
      },
    };
  }

  return {
    sources: [publisher],
    component: {
      ...commonComponent,
      status: "online",
      details: {
        publisherMode: "whip",
        profiles: publisher.descriptor.profiles.map(profile => profile.id).join(","),
      },
    },
  };
}

export function createPiEventDescriptors(
  cameraEnabled: boolean,
  arduinoDescriptors: readonly DeviceEventDescriptor[] = [],
  availability: readonly ConnectedDeviceActionAvailability[] = [],
): DeviceEventDescriptor[] {
  const descriptors: DeviceEventDescriptor[] = [
    {
      event: "device.component.status",
      capability: "device",
      capabilityLabel: "Device",
      label: "Component status",
      delivery: { mode: "latest_state", maximumAgeMs: 5 * 60_000 },
    },
    {
      event: "sensor.temperature.reading",
      capability: "temperature",
      capabilityLabel: "Temperature",
      label: `Temperature reading (stream key: ${temperatureEventSensorId})`,
      delivery: { mode: "latest_state", maximumAgeMs: 2 * 60_000 },
    },
    {
      event: "sensor.motion.detected",
      capability: "motion",
      capabilityLabel: "Motion",
      label: "Motion detected",
      delivery: { mode: "durable_event", maximumAgeMs: 2 * 60_000 },
    },
    {
      event: "sensor.motion.cleared",
      capability: "motion",
      capabilityLabel: "Motion",
      label: "Motion cleared",
      delivery: { mode: "durable_event", maximumAgeMs: 2 * 60_000 },
    },
    ...(cameraEnabled ? [
      {
        event: "sensor.camera.snapshot",
        capability: "camera",
        capabilityLabel: "Camera",
        label: "Camera snapshot",
        delivery: { mode: "durable_event" as const, maximumAgeMs: 10 * 60_000 },
      },
      {
        event: "sensor.camera.error",
        capability: "camera",
        capabilityLabel: "Camera",
        label: "Camera error",
        delivery: { mode: "durable_event" as const, maximumAgeMs: 10 * 60_000 },
      },
    ] : []),
    ...arduinoDescriptors.map(descriptor => descriptor.event === "arduino.button.pressed"
      ? { ...descriptor, delivery: { mode: "durable_event" as const, maximumAgeMs: 5 * 60_000 } }
      : descriptor),
  ];

  return descriptors.filter(descriptor => {
    if (descriptor.event === "sensor.temperature.reading") return isPiActionAvailable(availability, "sensor_read_temperature");

    if (descriptor.event.startsWith("sensor.motion.")) return isPiActionAvailable(availability, "sensor_read_motion");

    return true;
  });
}

function isPiActionAvailable(availability: readonly ConnectedDeviceActionAvailability[], action: string): boolean {
  return !availability.some(item => item.action === action && item.status === "unavailable");
}

function readEventStreamKey(payload: unknown, field: string, fallback: string): string {
  if (!payload || typeof payload !== "object") return fallback;

  const value = (payload as Record<string, unknown>)[field];

  return typeof value === "string" && value.trim() ? value.trim().slice(0, 160) : fallback;
}

function isPermanentRuntimeFailure(event: LocalAgentLifecycleEvent): boolean {
  if (event.state !== "error") {
    return false;
  }

  return event.reason === "auth_failed"
    || event.reason === "device_revoked"
    || event.reason === "device_event_delivery_failed"
    || event.reason === "permission_denied"
    || event.reason === "session_expired"
    || event.reason === "session_verification_failed";
}

function sanitizeCameraError(message: string): string {
  return message.replace(/gdk_[A-Za-z0-9_-]+_[A-Za-z0-9_-]+/g, "gdk_[redacted]").slice(0, 500);
}

function isPiArduinoAction(action: string): boolean {
  return action === "arduino_ping" || action === "arduino_led_set_state";
}

function readBooleanEnvironment(name: string): boolean {
  const value = process.env[name]?.trim().toLowerCase();

  return value === "1" || value === "true" || value === "yes" || value === "on";
}
