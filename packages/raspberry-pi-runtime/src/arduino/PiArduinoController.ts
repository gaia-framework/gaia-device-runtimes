import type { DeviceActionDescriptor } from "@gaia-framework/action-executor-core";
import type { ConnectedDeviceActionAvailability, ConnectedDeviceComponent, DeviceEventDescriptor, DeviceEventInput, LocalAgentCapabilitySnapshot } from "@gaia-framework/local-agent";
import { GatewayComponentManager } from "@gaia-framework/device-runtime-core";
import type { ArduinoSerialClient, GatewayComponentActionMapping } from "@gaia-framework/device-runtime-core";

export interface PiArduinoControllerOptions {
  createSerialClient: () => ArduinoSerialClient;
  healthCheckIntervalMs?: number;
  reconnectEnabled?: boolean;
  reconnectIntervalMs?: number;
  required?: boolean;
}

export class PiArduinoController {
  private readonly required: boolean;
  private readonly manager: GatewayComponentManager;

  constructor(options: PiArduinoControllerOptions) {
    this.required = options.required ?? false;
    this.manager = new GatewayComponentManager({
      component: {
        id: "arduino-uno-usb-0",
        type: "arduino",
        label: "Arduino UNO USB",
        role: "io-coprocessor",
        connection: "usb-serial",
      },
      createClient: options.createSerialClient,
      mapAction: mapFirmwareAction,
      healthAction: "arduino_ping",
      healthCheckIntervalMs: options.healthCheckIntervalMs ?? 5_000,
      reconnectEnabled: options.reconnectEnabled ?? true,
      reconnectIntervalMs: options.reconnectIntervalMs ?? options.healthCheckIntervalMs ?? 5_000,
      required: this.required,
      logPrefix: "Pi Arduino component",
    });
  }

  async initialize(): Promise<void> {
    await this.manager.initialize();
  }

  isRequired(): boolean {
    return this.required;
  }

  markUnavailable(reason?: string): void {
    this.manager.markUnavailable(reason);
  }

  getActionDescriptors(): DeviceActionDescriptor[] {
    return this.manager.getActionDescriptors();
  }

  getSupportedActions(): string[] {
    return this.manager.getSupportedActions();
  }

  getActionAvailability(): ConnectedDeviceActionAvailability[] {
    return this.manager.getActionAvailability();
  }

  getEventDescriptors(): DeviceEventDescriptor[] {
    return this.manager.getEventDescriptors();
  }

  getSupportedEvents(): string[] {
    return this.manager.getSupportedEvents();
  }

  getCapabilitySnapshot(): LocalAgentCapabilitySnapshot {
    return this.manager.getCapabilitySnapshot();
  }

  onDeviceEvent(listener: (event: DeviceEventInput) => void): void {
    this.manager.onDeviceEvent(listener);
  }

  onComponentStatusEvent(listener: (event: DeviceEventInput) => void): void {
    this.manager.onComponentStatusEvent(listener);
  }

  onCapabilitySnapshot(listener: (snapshot: LocalAgentCapabilitySnapshot) => void): void {
    this.manager.onCapabilitySnapshot(listener);
  }

  startHealthMonitor(): void {
    this.manager.startHealthMonitor();
  }

  getComponents(): ConnectedDeviceComponent[] {
    return this.manager.getComponents();
  }

  async invokeAction(action: string, payload: unknown): Promise<unknown> {
    return this.manager.invokeAction(action, payload);
  }

  async dispose(): Promise<void> {
    await this.manager.dispose();
  }
}

function mapFirmwareAction(action: DeviceActionDescriptor): GatewayComponentActionMapping | undefined {
  if (action.action === "arduino_ping") {
    return {
      firmwareAction: action.action,
      descriptor: {
        ...action,
        action: "arduino_ping",
        capability: "arduino",
        capabilityLabel: "Arduino",
        label: action.label || "Ping Arduino",
        kind: "sensor",
      },
    };
  }

  if (action.action === "led_set_state") {
    return {
      firmwareAction: action.action,
      descriptor: {
        ...action,
        action: "arduino_led_set_state",
        capability: "arduino",
        capabilityLabel: "Arduino",
        label: "Set Arduino built-in LED",
        kind: "actuator",
      },
    };
  }

  return undefined;
}
