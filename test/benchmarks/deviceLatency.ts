import assert from "node:assert/strict";
import os from "node:os";
import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";
import { ArduinoSerialClient } from "@gaia-framework/device-runtime-core";
import { NodeSerialTransport } from "@gaia-framework/device-runtime-core/node-serial";
import { GpiodHelperDriver } from "@gaia-framework/raspberry-pi-runtime/testing";
import { RpicamStillCamera } from "../../packages/raspberry-pi-runtime/dist/camera/RpicamStillCamera.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: "string" },
    chip: { type: "string", default: "gpiochip0" },
    line: { type: "string" },
    samples: { type: "string" },
  },
});
const mode = positionals[0];

assert.ok(positionals.length === 1 && ["serial", "gpio", "snapshot"].includes(mode),
  "Usage: yarn benchmark serial --port COM3 | gpio --line 18 | snapshot [--samples N]");

const samples = Number(values.samples ?? (mode === "snapshot" ? 5 : 100));

assert.ok(Number.isInteger(samples) && samples > 0 && samples <= 1_000, "samples must be between 1 and 1000");

let initialize: () => Promise<unknown>;
let operation: () => Promise<unknown>;
let dispose: () => Promise<void>;

if (mode === "serial") {
  assert.ok(values.port, "serial requires an explicit --port");

  const client = new ArduinoSerialClient({ transport: new NodeSerialTransport({ path: values.port, baudRate: 115_200 }) });

  initialize = () => client.connect();
  operation = async () => {
    const result = await client.sendCommand("arduino_ping", {}) as { ok?: boolean };

    assert.equal(result.ok, true);
  };
  dispose = () => client.dispose();
} else if (mode === "gpio") {
  const line = Number(values.line);

  assert.ok(values.line !== undefined && Number.isInteger(line) && line >= 0, "gpio requires a non-negative --line");

  const driver = new GpiodHelperDriver({ chip: values.chip, inputLines: [line] });

  initialize = () => driver.initialize();
  operation = () => driver.readInput(line);
  dispose = () => driver.dispose();
} else {
  const camera = new RpicamStillCamera();

  initialize = () => camera.initialize();
  operation = () => camera.captureImage();
  dispose = () => camera.dispose();
}

try {
  const startup = performance.now();

  await initialize();

  const startupMs = performance.now() - startup;

  for (let index = 0; index < 2; index++) await operation();

  const times: number[] = [];
  const cpuBefore = process.cpuUsage();
  const started = performance.now();
  let peakObservedRss = process.memoryUsage().rss;

  for (let index = 0; index < samples; index++) {
    const before = performance.now();

    await operation();

    times.push(performance.now() - before);
    peakObservedRss = Math.max(peakObservedRss, process.memoryUsage().rss);
  }

  const elapsedMs = performance.now() - started;
  const cpu = process.cpuUsage(cpuBefore);

  times.sort((left, right) => left - right);

  const percentile = (value: number) => Number(times[Math.max(0, Math.ceil(times.length * value) - 1)].toFixed(3));

  console.log(JSON.stringify({
    mode,
    samples,
    warmupSamples: 2,
    node: process.version,
    platform: process.platform,
    architecture: process.arch,
    cpuModel: os.cpus()[0]?.model,
    startupMs: Number(startupMs.toFixed(3)),
    medianMs: percentile(0.5),
    p95Ms: percentile(0.95),
    maximumMs: percentile(1),
    elapsedMs: Number(elapsedMs.toFixed(3)),
    nodeCpuMs: (cpu.user + cpu.system) / 1_000,
    peakObservedNodeRssBytes: peakObservedRss,
  }, null, 2));
} finally {
  await dispose();
}
