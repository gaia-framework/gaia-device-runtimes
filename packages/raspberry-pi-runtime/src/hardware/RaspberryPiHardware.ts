import type { ConnectedDeviceActionAvailability } from "@gaia-framework/local-agent";
import { GpioOutputDriver } from "./GpioOutputDriver.js";
import { GpiodHelperDriver } from "./GpiodHelperDriver.js";
import { LightState, MotionReading, PiHardware, ServoState, TemperatureReading } from "./PiHardware.js";

export interface RaspberryPiHardwareOptions {
  gpioChip?: string;
  lightLine?: number;
  motionLine?: number;
  gpioDriver?: GpioOutputDriver;
}

export class RaspberryPiHardware implements PiHardware {
  private readonly lightLine: number;
  private readonly motionLine?: number;
  private readonly driver: GpioOutputDriver;
  private readonly lights = new Map<string, LightState>();
  private initialized = false;

  constructor(options: RaspberryPiHardwareOptions = {}) {
    this.lightLine = options.lightLine ?? readPositiveInteger("GAIA_PI_LIGHT_PIN", 17);
    this.motionLine = options.motionLine ?? readOptionalPositiveInteger("GAIA_PI_MOTION_PIN");
    this.driver = options.gpioDriver ?? new GpiodHelperDriver({
      chip: options.gpioChip ?? process.env.GAIA_PI_GPIO_CHIP ?? "gpiochip0",
      outputLines: [this.lightLine],
      inputLines: this.motionLine === undefined ? [] : [this.motionLine],
    });
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;

    try {
      await this.driver.initialize();
      await this.driver.setOutput(this.lightLine, false);

      this.initialized = true;
    } catch (error) {
      await this.driver.dispose().catch(() => undefined);

      throw error;
    }
  }

  getActionAvailability(): ConnectedDeviceActionAvailability[] {
    const updatedAt = new Date().toISOString();
    const unavailable = [
      { action: "sensor_read_temperature", reason: "temperature_driver_unconfigured" },
      { action: "servo_set_angle", reason: "servo_driver_unconfigured" },
      { action: "lights_set_brightness", reason: "brightness_driver_unconfigured" },
      ...(!this.isMotionSensorAvailable()
        ? [{ action: "sensor_read_motion", reason: "motion_sensor_unconfigured" }]
        : []),
    ];

    return unavailable.map(item => ({ ...item, status: "unavailable", updatedAt }));
  }

  async dispose(): Promise<void> {
    if (!this.initialized) return;

    await this.driver.setOutput(this.lightLine, false).catch(() => undefined);
    await this.driver.dispose();

    this.initialized = false;
  }

  async turnLightOn(zone: string): Promise<LightState> {
    const current = this.getLight(zone);
    const next = { ...current, on: true, brightness: current.brightness || 100 };

    await this.driver.setOutput(this.lightLine, true);

    this.lights.set(zone, next);

    return next;
  }

  async turnLightOff(zone: string): Promise<LightState> {
    const current = this.getLight(zone);
    const next = { ...current, on: false };

    await this.driver.setOutput(this.lightLine, false);

    this.lights.set(zone, next);

    return next;
  }

  async setLightBrightness(_zone: string, _brightness: number): Promise<LightState> {
    throw new Error("brightness_driver_unconfigured");
  }

  async readTemperature(_sensorId: string): Promise<TemperatureReading> {
    throw new Error("temperature_driver_unconfigured");
  }

  async readMotion(sensorId: string): Promise<MotionReading> {
    const normalizedSensorId = sensorId.trim() || "pir";

    if (this.motionLine === undefined) {
      throw new Error("motion_sensor_unconfigured");
    }

    const motion = await this.driver.readInput(this.motionLine);

    return {
      sensorId: normalizedSensorId,
      motion,
      detectedAt: motion ? new Date().toISOString() : undefined,
      source: `gpio-${this.motionLine}`,
    };
  }

  isMotionSensorAvailable(): boolean {
    return this.motionLine !== undefined;
  }

  async setServoAngle(_channel: number, _angle: number): Promise<ServoState> {
    throw new Error("servo_driver_unconfigured");
  }

  private getLight(zone: string): LightState {
    return this.lights.get(zone) ?? { zone, on: false, brightness: 100 };
  }
}

function readPositiveInteger(name: string, fallback: number): number {
  const raw = process.env[name];

  if (!raw) return fallback;

  const parsed = Number(raw);

  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`${name} must be a non-negative integer GPIO line offset.`);
  }

  return parsed;
}

function readOptionalPositiveInteger(name: string): number | undefined {
  const raw = process.env[name];

  if (!raw) return undefined;

  const parsed = Number(raw);

  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`${name} must be a non-negative integer GPIO line offset.`);
  }

  return parsed;
}
