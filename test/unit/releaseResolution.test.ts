import assert from "node:assert/strict";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const resolver = path.resolve("scripts/release/resolve-release.ts");
const packages = [
  { key: "raspberry-pi-runtime", manifest: "packages/raspberry-pi-runtime/package.json" },
  { key: "arduino-serial-runtime", manifest: "packages/arduino-serial-runtime/package.json" },
  { key: "device-runtime-host", manifest: "apps/device-runtime-host/package.json" },
];

test("release resolver preserves package tags, archives and manual prerelease selection", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "gaia-release-resolution-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  for (const definition of packages) {
    const manifestPath = path.join(root, definition.manifest);
    await fs.mkdir(path.dirname(manifestPath), { recursive: true });
    await fs.writeFile(manifestPath, JSON.stringify({ version: "0.1.0-rc.2" }));
  }

  for (const definition of packages) {
    for (const refType of ["tag", "branch"]) {
      const result = resolve(root, {
        GITHUB_REF_TYPE: refType,
        GITHUB_REF_NAME: `${definition.key}-v0.1.0-rc.2`,
        REQUESTED_PACKAGE: definition.key,
      });

      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, new RegExp(`^workspace=@gaia-framework/${definition.key}$`, "m"));
      assert.match(result.stdout, new RegExp(`^archive=${definition.key}\\.tgz$`, "m"));
      assert.match(result.stdout, /^npm_tag=next$/m);
      assert.match(result.stdout, /^prerelease=true$/m);
    }
  }

  const wrongTag = resolve(root, { GITHUB_REF_TYPE: "tag", GITHUB_REF_NAME: "device-runtime-host-v0.2.0" });
  assert.notEqual(wrongTag.status, 0);
  assert.match(wrongTag.stderr, /does not match/);

  const unknownPackage = resolve(root, { GITHUB_REF_TYPE: "branch", REQUESTED_PACKAGE: "not-a-runtime" });
  assert.notEqual(unknownPackage.status, 0);
  assert.match(unknownPackage.stderr, /Unable to resolve release package/);
});

function resolve(cwd: string, env: NodeJS.ProcessEnv): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [resolver], {
    cwd,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env },
    encoding: "utf8",
  });
}
