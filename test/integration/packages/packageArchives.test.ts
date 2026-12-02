import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

const yarn = process.execPath;
const yarnArguments = [path.resolve(".yarn", "releases", "yarn-4.12.0.cjs")];
const outputRoot = path.resolve("out", "package-inspection");

await fs.mkdir(outputRoot, { recursive: true });

const packages = [
  {
    name: "@gaia-framework/raspberry-pi-runtime",
    archive: "raspberry-pi-runtime.tgz",
    required: [
      "package/README.md",
      "package/dist/camera/rpicamWhipPublisherHelper.py",
      "package/dist/hardware/pi-gpiod-helper.py",
      "package/dist/index.js",
      "package/dist/installation/install-systemd.sh",
      "package/dist/installation/install-whip.sh",
      "package/dist/installation/install-whip-compat.sh",
      "package/dist/testing.js",
    ],
    exports: ["piRuntime", "raspberryPiRuntime", "startPiRuntime", "startRaspberryPiRuntime", "PI_CAMERA_CAPTURE_DIMENSIONS"],
  },
  {
    name: "@gaia-framework/arduino-serial-runtime",
    archive: "arduino-serial-runtime.tgz",
    required: ["package/dist/index.js", "package/README.md"],
    exports: ["arduinoRuntime", "arduinoSerialRuntime", "startArduinoRuntime", "startArduinoSerialRuntime"],
  },
  {
    name: "@gaia-framework/device-runtime-host",
    archive: "device-runtime-host.tgz",
    required: ["package/dist/index.js", "package/dist/bin/gaia-device.js", "package/README.md"],
    exports: ["deviceRuntimes"],
  },
];

for (const definition of packages) {
  test(`${definition.name} archive includes required assets and public exports`, async t => {
    const archive = path.join(outputRoot, definition.archive);

    run(yarn, [...yarnArguments, "workspace", definition.name, "pack", "--out", archive], true);

    const listing = run("tar", ["-tzf", archive], true).stdout.split(/\r?\n/).filter(Boolean);

    for (const requiredPath of ["package/LICENSE", ...definition.required]) {
      assert.ok(listing.includes(requiredPath), `${definition.name} archive is missing ${requiredPath}`);
    }

    assert.equal(listing.some(entry => entry.includes(".test.")), false, `${definition.name} archive contains tests`);

    const extractionRoot = await fs.mkdtemp(path.join(outputRoot, "extracted-"));

    t.after(() => fs.rm(extractionRoot, { recursive: true, force: true }));

    run("tar", ["-xzf", archive, "-C", extractionRoot]);

    assert.deepEqual(await fs.readFile(path.join(extractionRoot, "package/LICENSE")), await fs.readFile("LICENSE"));
    const manifest = JSON.parse(await fs.readFile(path.join(extractionRoot, "package/package.json"), "utf8"));
    assert.equal(manifest.license, "MIT");
    assert.equal(manifest.publishConfig.access, "public");
    if (definition.name === "@gaia-framework/device-runtime-host") {
      for (const runtime of ["raspberry-pi-runtime", "arduino-serial-runtime"]) {
        const local = JSON.parse(await fs.readFile(`packages/${runtime}/package.json`, "utf8"));
        assert.equal(manifest.dependencies[local.name], `^${local.version}`);
      }
    }

    const module: Record<string, unknown> = await import(pathToFileURL(path.join(extractionRoot, "package/dist/index.js")).href);

    for (const exportedName of definition.exports) {
      assert.ok(exportedName in module, `${definition.name} does not export ${exportedName}`);
    }

    if (definition.name === "@gaia-framework/device-runtime-host") {
      const executable = path.join(extractionRoot, "package/dist/bin/gaia-device.js");
      const usage = spawnSync(process.execPath, [executable], { encoding: "utf8", shell: false });
      // The shared CLI returns one when no command is supplied; keep that contract.
      assert.equal(usage.status, 1, usage.stderr);
      assert.match(usage.stdout, /gaia-device/);
      assert.match(usage.stdout, /enroll/);
      assert.match(usage.stdout, /start/);
      assert.match(usage.stdout, /Supported runtimes: arduino, linux, pi/);
    }
  });
}

function run(command: string, args: string[], capture = false): { stdout: string } {
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    encoding: "utf8",
    shell: false,
    stdio: capture ? "pipe" : "inherit",
  });

  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed (${result.status}): ${result.stderr || result.stdout || result.error?.message || ""}`);
  }

  return { stdout: result.stdout ?? "" };
}
