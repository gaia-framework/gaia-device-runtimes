export interface GpioOutputDriver {
  initialize(): Promise<void>;
  setOutput(line: number, value: boolean): Promise<void>;
  readInput(line: number): Promise<boolean>;
  dispose(): Promise<void>;
}
