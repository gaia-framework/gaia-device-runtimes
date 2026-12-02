import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { RpicamStillCamera } from "./RpicamStillCamera.js";

test("still captures keep their defaults and use isolated temporary files", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "gaia-still-camera-"));

  t.after(() => fs.rm(directory, { recursive: true, force: true }));

  const outputs: string[] = [];
  const camera = new RpicamStillCamera({
    outputDir: directory,
    capture: async (arguments_, timeout) => {
      const output = arguments_[arguments_.indexOf("--output") + 1];

      outputs.push(output);

      assert.equal(arguments_[arguments_.indexOf("--timeout") + 1], "1000");
      assert.equal(timeout, 15_000);

      await fs.writeFile(output, Buffer.from("jpeg-fixture"));
    },
  });

  const captures = await Promise.all([camera.captureImage(), camera.captureImage()]);

  assert.equal(new Set(outputs).size, 2);
  assert.ok(captures.every(capture => capture.buffer.toString() === "jpeg-fixture"));
  assert.deepEqual(await fs.readdir(directory), []);
});

test("failed still captures remove partial files and propagate the original failure", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "gaia-still-failure-"));

  t.after(() => fs.rm(directory, { recursive: true, force: true }));

  const camera = new RpicamStillCamera({
    outputDir: directory,
    capture: async arguments_ => {
      await fs.writeFile(arguments_[arguments_.indexOf("--output") + 1], "partial");

      throw new Error("camera disconnected");
    },
  });

  await assert.rejects(camera.captureImage(), /camera disconnected/);

  assert.deepEqual(await fs.readdir(directory), []);
});
