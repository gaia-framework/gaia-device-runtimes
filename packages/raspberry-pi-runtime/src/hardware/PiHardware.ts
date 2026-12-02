import type { ConnectedDeviceActionAvailability } from "@gaia-framework/local-agent";

export interface LightState {
  zone: string;
  on: boolean;
  brightness: number;
}

export interface TemperatureReading {
  sensorId: string;
  celsius: number;
  fahrenheit: number;
}

export interface MotionReading {
  sensorId: string;
  motion: boolean;
  detectedAt?: string;
  source: string;
}

export interface ServoState {
  channel: number;
  angle: number;
}

export interface PiHardware {
  /** Omitted by existing custom drivers whose implemented actions remain available. */
  getActionAvailability?(): ConnectedDeviceActionAvailability[];
  initialize(): Promise<void>;
  dispose(): Promise<void>;
  turnLightOn(zone: string): Promise<LightState>;
  turnLightOff(zone: string): Promise<LightState>;
  setLightBrightness(zone: string, brightness: number): Promise<LightState>;
  readTemperature(sensorId: string): Promise<TemperatureReading>;
  readMotion(sensorId: string): Promise<MotionReading>;
  isMotionSensorAvailable(): boolean;
  setServoAngle(channel: number, angle: number): Promise<ServoState>;
}
