import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  firmwareFixtureRoot,
  firmwareProjects,
  firmwareSdkRoot,
  generateFirmwareFixtures,
} from "../../support/generateFirmwareFixtures.ts";

test("acceptance firmware assembles local sketches with the exact installed CLI SDK", async t => {
  const output = await fs.mkdtemp(path.join(os.tmpdir(), "gaia-firmware-generation-"));
  t.after(() => fs.rm(output, { recursive: true, force: true }));

  const version = await generateFirmwareFixtures(output);
  const sdk = await readTree(firmwareSdkRoot);
  assert.ok(sdk.size > 0, "The installed CLI must contain the firmware SDK.");

  for (const project of firmwareProjects) {
    const source = path.join(firmwareFixtureRoot, project.name);
    const generated = path.join(output, project.name);
    const sketch = `${project.name}.ino`;

    if (project.customSketch) {
      assert.deepEqual(await fs.readFile(path.join(generated, sketch)), await fs.readFile(path.join(source, sketch)));

      const fixtureFiles = await readTree(source);

      assert.equal([...fixtureFiles.keys()].some(file => file.startsWith("src/gaia/")), false, "Acceptance fixtures must not vendor the SDK.");
    } else {
      assert.equal(await exists(path.join(source, sketch)), false, "Unmodified CLI sketches must not be vendored.");

      assert.ok((await fs.readFile(path.join(generated, sketch))).length > 0, "The CLI must generate its serial sketch.");
    }

    if (project.sdk) {
      assert.deepEqual(await readTree(path.join(generated, "src/gaia")), sdk, `${project.name} SDK differs from the installed CLI.`);
    } else {
      assert.equal(await exists(path.join(generated, "src/gaia")), false);
    }

    if (project.configuration) {
      const placeholder = await fs.readFile(path.join(source, "gaia_config.example.h"));
      assert.deepEqual(await fs.readFile(path.join(generated, "gaia_config.example.h")), placeholder);
      assert.deepEqual(await fs.readFile(path.join(generated, "gaia_config.h")), placeholder);
    }
  }

  const provenance = JSON.parse(await fs.readFile(path.join(output, "firmware-build.json"), "utf8")) as {
    frameworkCli: string;
    projects: string[];
  };
  assert.equal(provenance.frameworkCli, `@gaia-framework/device-runtime-cli@${version}`);
  assert.deepEqual(provenance.projects, firmwareProjects.map(project => project.name));
});

test("regeneration removes stale SDK files and reapplies tracked sketches and placeholders", async t => {
  const output = await fs.mkdtemp(path.join(os.tmpdir(), "gaia-firmware-regeneration-"));
  t.after(() => fs.rm(output, { recursive: true, force: true }));

  await generateFirmwareFixtures(output);
  const project = path.join(output, "workbench-uno");
  const staleFile = path.join(project, "src/gaia/obsolete-sdk-file.h");
  await fs.writeFile(staleFile, "obsolete build output");
  await fs.writeFile(path.join(project, "workbench-uno.ino"), "stale generated sketch");
  await fs.writeFile(path.join(project, "gaia_config.h"), "stale generated config");

  await generateFirmwareFixtures(output);

  assert.equal(await exists(staleFile), false);
  assert.deepEqual(
    await fs.readFile(path.join(project, "workbench-uno.ino")),
    await fs.readFile(path.join(firmwareFixtureRoot, "workbench-uno/workbench-uno.ino")),
  );
  assert.deepEqual(
    await fs.readFile(path.join(project, "gaia_config.h")),
    await fs.readFile(path.join(firmwareFixtureRoot, "workbench-uno/gaia_config.example.h")),
  );
});

async function exists(file: string): Promise<boolean> {
  try {
    await fs.access(file);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function readTree(root: string): Promise<Map<string, Buffer>> {
  const result = new Map<string, Buffer>();

  async function visit(directory: string, prefix: string): Promise<void> {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));

    for (const entry of entries) {
      const relative = path.posix.join(prefix, entry.name);
      const absolute = path.join(directory, entry.name);

      if (entry.isDirectory()) await visit(absolute, relative);
      else result.set(relative, await fs.readFile(absolute));
    }
  }

  await visit(root, "");
  return result;
}
