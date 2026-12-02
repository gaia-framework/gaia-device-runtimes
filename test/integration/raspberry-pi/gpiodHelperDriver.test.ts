import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { GpiodHelperDriver } from "@gaia-framework/raspberry-pi-runtime/testing";

async function main(t: TestContext): Promise<void> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "gaia-gpio-helper-smoke-"));
  const helperPath = path.join(tempDir, "fake-gpiod-helper.ts");
  const logPath = path.join(tempDir, "commands.jsonl");

  await fs.copyFile(path.resolve("test/integration/raspberry-pi/fixtures/gpiodHelper.ts"), helperPath);

  const driver = new GpiodHelperDriver({
    chip: "gpiochip-smoke",
    outputLines: [17],
    inputLines: [18],
    helperPath,
    pythonExecutable: process.execPath,
  });

  t.after(async () => {
    await driver.dispose();
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  await driver.initialize();
  await driver.setOutput(17, true);
  await driver.setOutput(17, false);

  const inputValue = await driver.readInput(18);

  if (inputValue !== true) {
    throw new Error("Fake GPIO helper did not return the expected input value");
  }

  await driver.dispose();

  const commands = (await fs.readFile(logPath, "utf8"))
    .trim()
    .split(/\r?\n/)
    .map(line => JSON.parse(line));

  if (!commands.some(command => command.command === "set" && command.line === 17 && command.value === true)) {
    throw new Error(`Fake GPIO helper did not receive set true command: ${JSON.stringify(commands)}`);
  }

  if (!commands.some(command => command.command === "set" && command.line === 17 && command.value === false)) {
    throw new Error(`Fake GPIO helper did not receive set false command: ${JSON.stringify(commands)}`);
  }

  if (!commands.some(command => command.command === "read" && command.line === 18)) {
    throw new Error(`Fake GPIO helper did not receive read command: ${JSON.stringify(commands)}`);
  }

  if (!commands.some(command => command.command === "close")) {
    throw new Error(`Fake GPIO helper did not receive close command: ${JSON.stringify(commands)}`);
  }

  console.log("GPIO helper driver smoke test passed");
}

test("GPIO helper driver exchanges commands with its subprocess", { timeout: 30_000 }, main);

for (const mode of ["delayed", "silent", "exit"]) {
  test(`GPIO helper startup handles ${mode} readiness without hanging`, { timeout: 10_000 }, async t => {
    const driver = new GpiodHelperDriver({
      chip: mode,
      outputLines: [17],
      helperPath: path.resolve("test/integration/raspberry-pi/fixtures/gpiodStartup.ts"),
      pythonExecutable: process.execPath,
      startupTimeoutMs: mode === "silent" ? 250 : 3_000,
    });

    t.after(() => driver.dispose());

    if (mode === "delayed") {
      await driver.initialize();

      assert.equal(await driver.readInput(18), false);
    } else {
      await assert.rejects(driver.initialize(), mode === "silent" ? /startup timed out/ : /exited unexpectedly/);
      await assert.rejects(driver.setOutput(17, true), /not running/);
    }
  });
}
