import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire, findPackageJSON } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { npmPackages } from "./npm-packages.ts";

export function checkInstalledHost(project: string): void {
  const consumer = createRequire(path.join(project, "package.json"));
  const hostEntry = consumer.resolve("@gaia-framework/device-runtime-host");
  for (const [key, pkg] of Object.entries(npmPackages)) {
    const expected = JSON.parse(readFileSync(pkg.manifest, "utf8"));
    const base = key === "device-runtime-host" ? path.join(project, "package.json") : hostEntry;
    const installed = findPackageJSON(expected.name, pathToFileURL(base));
    assert.ok(installed, "Missing installed package " + expected.name);
    const actual = JSON.parse(readFileSync(installed, "utf8"));
    assert.equal(actual.version, expected.version, "Unexpected installed version for " + expected.name);
  }
  const host = path.join(project, "node_modules/@gaia-framework/device-runtime-host");
  const { bin } = JSON.parse(readFileSync(path.join(host, "package.json"), "utf8"));
  const usage = spawnSync(process.execPath, [path.join(host, bin["gaia-device"])], { cwd: project, encoding: "utf8" });
  assert.equal(usage.status, 1, usage.stderr);
  assert.match(usage.stdout, /Supported runtimes: arduino, linux, pi/);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const project = mkdtempSync(path.join(os.tmpdir(), "platform-consumer-"));
  try {
    const { name, version } = JSON.parse(readFileSync(npmPackages["device-runtime-host"].manifest, "utf8"));
    writeFileSync(path.join(project, "package.json"), JSON.stringify({ private: true, dependencies: { [name]: version } }));
    writeFileSync(path.join(project, ".yarnrc.yml"), [
      "nodeLinker: node-modules", "enableGlobalCache: false", "enableImmutableInstalls: false",
      "npmRegistryServer: https://registry.npmjs.org",
    ].join("\n"));
    execFileSync(process.execPath, [path.resolve(".yarn/releases/yarn-4.12.0.cjs"), "install"], { cwd: project, stdio: "inherit" });
    checkInstalledHost(project);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}
