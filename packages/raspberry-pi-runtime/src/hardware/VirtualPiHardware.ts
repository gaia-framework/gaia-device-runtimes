import { LightState, MotionReading, PiHardware, ServoState, TemperatureReading } from "./PiHardware.js";

export class VirtualPiHardware implements PiHardware {
  private readonly lights = new Map<string, LightState>();
  private readonly servos = new Map<number, ServoState>();
  private readonly motionSequence: boolean[];
  private motionIndex = 0;

  constructor(options: { motionSequence?: boolean[] } = {}) {
    this.motionSequence = options.motionSequence ?? readMotionSequenceFromEnv();
  }

  async initialize(): Promise<void> {
    return;
  }

  async dispose(): Promise<void> {
    return;
  }

  async turnLightOn(zone: string): Promise<LightState> {
    const current = this.getLight(zone);
    const next = { ...current, on: true };
    this.lights.set(zone, next);
    return next;
  }

  async turnLightOff(zone: string): Promise<LightState> {
    const current = this.getLight(zone);
    const next = { ...current, on: false };
    this.lights.set(zone, next);
    return next;
  }

  async setLightBrightness(zone: string, brightness: number): Promise<LightState> {
    const current = this.getLight(zone);
    const next = { ...current, on: brightness > 0, brightness: clamp(brightness, 0, 100) };
    this.lights.set(zone, next);
    return next;
  }

  async readTemperature(sensorId: string): Promise<TemperatureReading> {
    const normalizedSensorId = sensorId.trim() || "ambient";
    const celsius = normalizedSensorId === "bench" ? 22.4 : 21.7;
    return {
      sensorId: normalizedSensorId,
      celsius,
      fahrenheit: Number(((celsius * 9 / 5) + 32).toFixed(1)),
    };
  }

  async readMotion(sensorId: string): Promise<MotionReading> {
    const motion = this.nextMotionState();
    return {
      sensorId: sensorId.trim() || "pir",
      motion,
      detectedAt: motion ? new Date().toISOString() : undefined,
      source: "virtual-motion",
    };
  }

  isMotionSensorAvailable(): boolean {
    return this.motionSequence.length > 0;
  }

  async setServoAngle(channel: number, angle: number): Promise<ServoState> {
    const next = { channel, angle: clamp(angle, 0, 180) };
    this.servos.set(channel, next);
    return next;
  }

  private getLight(zone: string): LightState {
    return this.lights.get(zone) ?? { zone, on: false, brightness: 100 };
  }

  private nextMotionState(): boolean {
    if (this.motionSequence.length === 0) {
      return false;
    }

    const value = this.motionSequence[Math.min(this.motionIndex, this.motionSequence.length - 1)];
    this.motionIndex += 1;
    return value;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function readMotionSequenceFromEnv(): boolean[] {
  const raw = process.env.GAIA_PI_VIRTUAL_MOTION_SEQUENCE;
  if (!raw) {
    return [];
  }

  return raw
    .split(",")
    .map(value => value.trim().toLowerCase())
    .filter(Boolean)
    .map(value => value === "true" || value === "1" || value === "motion" || value === "detected");
}
