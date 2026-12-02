import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { packageFilename, priorArchiveVersions, readCatalog, sha256, type NativePackage } from "../../../scripts/release/apt/model.ts";
import { testApprovals } from "./fixtures.ts";
import { addPackage, auditSite, command, generateRepository, publicFingerprint } from "../../../scripts/release/apt/repository.ts";
import { extractSnapshot, retainSupersededSnapshot } from "../../../scripts/release/apt/publish.ts";
import { buildInputFingerprint, loadNativeBuilds, validateNativeVersion } from "../../../scripts/release/native/builds.ts";
import { nativeBuildPlan, nativeReleasePlan } from "../../../scripts/release/native/plan.ts";
import { assembleNativeRelease } from "../../../scripts/release/native/assets.ts";

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "gaia-apt-test-"));

fs.chmodSync(temporary, 0o755);

process.env.GNUPGHOME = path.join(temporary, "gnupg");
fs.mkdirSync(process.env.GNUPGHOME, { mode: 0o700 });

command("gpg", ["--batch", "--passphrase", "", "--quick-generate-key", "GAIA test fixture", "rsa3072", "sign", "1d"]);

const fingerprint = command("gpg", ["--with-colons", "--list-keys"]).split("\n")
  .find(line => line.startsWith("fpr:"))!.split(":")[9];

after(() => fs.rmSync(temporary, { recursive: true, force: true }));

function fixture(original: NativePackage, version = "1.0-1", architecture = "arm64"): { item: NativePackage; deb: string } {
  const directory = fs.mkdtempSync(path.join(temporary, "deb-"));

  fs.mkdirSync(path.join(directory, "DEBIAN"));
  fs.mkdirSync(path.join(directory, "usr/share/gaia-apt-test"), { recursive: true });
  fs.writeFileSync(path.join(directory, "usr/share/gaia-apt-test/version"), version);

  fs.writeFileSync(path.join(directory, "DEBIAN/control"), [
    `Package: ${original.name}`,
    `Version: ${version}`,
    `Architecture: ${architecture}`,
    "Maintainer: Test <test@example.invalid>",
    "Description: Disposable apt integration fixture",
    "",
  ].join("\n"));

  const item = { ...original, version };
  const deb = path.join(temporary, packageFilename(item));

  command("dpkg-deb", ["--build", "--root-owner-group", directory, deb]);

  item.sha256 = sha256(fs.readFileSync(deb));

  return { item, deb };
}

const manifest = testApprovals();

for (const original of manifest) {
  test(`${original.suite}: signed apt indexes, promotion, old versions, upgrade and rollback`, async context => {
    const root = path.join(temporary, original.suite);
    const first = fixture(original);

    addPackage(root, first.item, first.deb, "testing");
    generateRepository(root, fingerprint);

    const index = path.join(root, `dists/${original.suite}/main/binary-arm64/Packages`);

    assert.equal(fs.readFileSync(index, "utf8"), "");

    addPackage(root, first.item, first.deb, "main");
    generateRepository(root, fingerprint);
    const originalHashes = fs.readdirSync(path.join(path.dirname(index), "by-hash/SHA256"));
    const second = fixture(original, "1.0-2");

    addPackage(root, second.item, second.deb, "main");
    generateRepository(root, fingerprint);
    auditSite(root);

    const contents = fs.readFileSync(index, "utf8");

    assert.match(contents, /Version: 1\.0-1/);
    assert.match(contents, /Version: 1\.0-2/);

    for (const hash of originalHashes) {
      assert.ok(fs.existsSync(path.join(path.dirname(index), "by-hash/SHA256", hash)));
    }

    const state = path.join(temporary, `apt-${original.suite}`);
    const server = spawn(process.execPath, ["--input-type=module", "-e", `
      import http from 'node:http';
      import fs from 'node:fs';
      import path from 'node:path';

      const root = process.argv[1];

      const server = http.createServer((request, response) => {
        const file = path.resolve(root, '.' + new URL(request.url, 'http://localhost').pathname);

        if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
          response.writeHead(404).end();

          return;
        }

        fs.createReadStream(file).pipe(response);
      });

      server.listen(0, '127.0.0.1', () => console.log(server.address().port));
    `, root], { stdio: ["ignore", "pipe", "inherit"] });

    context.after(() => server.kill());

    const [port] = await once(server.stdout!, "data", { signal: AbortSignal.timeout(10_000) });

    fs.mkdirSync(path.join(state, "lists/partial"), { recursive: true });
    fs.mkdirSync(path.join(state, "archives/partial"), { recursive: true });
    fs.writeFileSync(path.join(state, "sources.list"),
      `deb [arch=arm64 signed-by=${root}/gaia-archive-keyring.gpg] http://127.0.0.1:${String(port).trim()} ${original.suite} main\n`);
    fs.writeFileSync(path.join(state, "status"), "");

    const options = [
      "-o", `Dir::Etc::sourcelist=${state}/sources.list`,
      "-o", "Dir::Etc::sourceparts=-",
      "-o", `Dir::State::lists=${state}/lists`,
      "-o", `Dir::State::status=${state}/status`,
      "-o", `Dir::Cache::archives=${state}/archives`,
      "-o", "APT::Architecture=arm64",
      "-o", "APT::Sandbox::User=root",
      "-o", "Debug::NoLocking=true",
    ];

    options.push("-o", "APT::Update::Error-Mode=any");

    command("apt-get", [...options, "update"]);

    for (const version of ["1.0-1", "1.0-2", "1.0-1"]) {
      command("apt-get", [...options, "--download-only", "--allow-downgrades", "-y", "install", `${original.name}=${version}`]);
      const deb = path.join(state, "archives", packageFilename({ ...original, version }));

      assert.ok(fs.existsSync(deb));

      // Use a disposable dpkg root, never the host's installed package database.
      const install = path.join(state, "installed");

      fs.mkdirSync(install, { recursive: true });
      command("dpkg", ["--force-architecture", "--force-script-chrootless", `--root=${install}`, "--install", deb]);

      assert.equal(fs.readFileSync(path.join(install, "usr/share/gaia-apt-test/version"), "utf8"), version);
    }

    const poolFile = path.join(root, `pool/${original.suite}/${original.name}/${packageFilename(second.item)}`);
    const correctBytes = fs.readFileSync(poolFile);

    fs.unlinkSync(path.join(state, "archives", packageFilename(second.item)));
    fs.appendFileSync(poolFile, "tampered payload");

    assert.throws(() => command("apt-get", [...options, "--download-only", "-y", "install", `${original.name}=1.0-2`]));

    fs.writeFileSync(poolFile, correctBytes);

    const archive = path.join(state, "site.tar.gz");

    command("tar", ["-czf", archive, "-C", root, "."]);

    const restored = path.join(state, "restored");

    extractSnapshot(archive, restored);

    assert.equal(fs.readFileSync(path.join(restored, "catalog.json"), "utf8"), fs.readFileSync(path.join(root, "catalog.json"), "utf8"));

    generateRepository(root, fingerprint, new Date(Date.now() - 45 * 24 * 60 * 60 * 1000));

    assert.throws(() => command("apt-get", [...options, "update"]));

    generateRepository(root, fingerprint);

    const release = path.join(root, "dists", original.suite, "InRelease");

    fs.writeFileSync(release, fs.readFileSync(release, "utf8").replace("Origin: GAIA", "Origin: TAMPERED"));

    assert.throws(() => command("apt-get", [...options, "update"]));
  });
}

test("refuses mismatched checksums, immutable version replacement, unwanted output and archive links", () => {
  const root = path.join(temporary, "invalid");
  const first = fixture(manifest[1], "2.0-1");

  addPackage(root, first.item, first.deb, "main");

  const other = { ...first.item, sha256: "0".repeat(64) };

  assert.throws(() => addPackage(root, other, first.deb, "main"), /checksum/);

  fs.appendFileSync(first.deb, "different");

  const changed = { ...first.item, sha256: sha256(fs.readFileSync(first.deb)) };

  assert.throws(() => addPackage(root, changed, first.deb, "main"), /immutable/);

  fs.writeFileSync(path.join(root, "private.tgz"), "not for publication");

  assert.throws(() => auditSite(root), /Unexpected/);

  fs.unlinkSync(path.join(root, "private.tgz"));
  fs.mkdirSync(path.join(root, "sources"));
  fs.symlinkSync("/etc/passwd", path.join(root, "sources/link"));

  const archive = path.join(temporary, "unsafe.tar.gz");

  command("tar", ["-czf", archive, "-C", root, "."]);

  assert.throws(() => extractSnapshot(archive, path.join(temporary, "unsafe")), /Unsafe/);
});

test("origin transition restore keeps prior main and retains superseded pool and by-hash for existing clients", () => {
  const selected = path.join(temporary, "pre-transition");
  const latest = path.join(temporary, "post-transition");
  for (const pkg of manifest) {
    const old = fixture(pkg, priorArchiveVersions[pkg.suite]);
    addPackage(selected, old.item, old.deb, "main");
  }
  generateRepository(selected, fingerprint);
  fs.cpSync(selected, latest, { recursive: true });
  for (const pkg of manifest) {
    const fresh = fixture(pkg, pkg.version);
    addPackage(latest, fresh.item, fresh.deb, "testing");
    addPackage(latest, fresh.item, fresh.deb, "main");
  }
  generateRepository(latest, fingerprint);
  retainSupersededSnapshot(selected, latest);
  generateRepository(selected, fingerprint);
  auditSite(selected);
  const catalog = readCatalog(selected);
  for (const pkg of manifest) {
    const oldVersion = priorArchiveVersions[pkg.suite];
    const index = `dists/${pkg.suite}/main/binary-arm64`;
    const dir = path.join(selected, index);
    assert.deepEqual(catalog.packages.find(i => i.suite === pkg.suite && i.version === pkg.version)?.components, ["testing"]);
    const versions = fs.readFileSync(path.join(dir, "Packages"), "utf8").match(/^Version: .+$/gm);
    assert.deepEqual(versions, [`Version: ${oldVersion}`]);
    for (const hash of fs.readdirSync(path.join(latest, index, "by-hash/SHA256"))) {
      assert.equal(sha256(fs.readFileSync(path.join(dir, "by-hash/SHA256", hash))), hash);
    }
  }
});

test("all keyring validators reject extra primary keys while allowing signing-key subkeys", () => {
  command("gpg", ["--batch", "--passphrase", "", "--quick-add-key", fingerprint, "rsa2048", "encr", "1d"]);

  const trusted = path.join(temporary, "trusted.gpg");
  const mixed = path.join(temporary, "mixed.gpg");

  fs.writeFileSync(trusted, execFileSync("gpg", ["--batch", "--export", fingerprint]));

  assert.equal(publicFingerprint(trusted), fingerprint);

  command("gpg", ["--batch", "--passphrase", "", "--quick-generate-key", "Untrusted archive fixture", "rsa2048", "sign", "1d"]);
  const attacker = command("gpg", ["--with-colons", "--list-keys", "Untrusted archive fixture"])
    .split("\n").find(line => line.startsWith("fpr:"))!.split(":")[9];

  fs.writeFileSync(mixed, Buffer.concat([
    fs.readFileSync(trusted),
    execFileSync("gpg", ["--batch", "--export", attacker]),
  ]));

  assert.throws(() => publicFingerprint(mixed), /exactly one primary/);

  for (const source of [
    "../../../packaging/raspberry-pi/configure-apt.sh",
    "../../acceptance/native-packages/publicApt.acceptance.ts",
  ]) {
    const text = fs.readFileSync(new URL(source, import.meta.url), "utf8");
    const parser = text.match(/\| awk -F: '([^']+)'/s)?.[1];

    assert.ok(parser, `Expected the real keyring parser in ${source}`);

    const trustedRecords = command("gpg", ["--batch", "--with-colons", "--show-keys", trusted]);
    const mixedRecords = command("gpg", ["--batch", "--with-colons", "--show-keys", mixed]);

    assert.equal(command("awk", ["-F:", parser], { input: trustedRecords }).trim(), fingerprint);
    assert.throws(() => command("awk", ["-F:", parser], { input: mixedRecords }));
  }
});

test("native build inputs enforce immutable reuse and strictly increasing Debian versions", () => {
  const root = path.join(temporary, "native-inputs");

  fs.mkdirSync(path.join(root, "packaging/raspberry-pi"), { recursive: true });
  fs.copyFileSync(new URL("../../../packaging/raspberry-pi/native-builds.json", import.meta.url),
    path.join(root, "packaging/raspberry-pi/native-builds.json"));

  for (const suite of ["bookworm", "trixie"]) {
    const directory = path.join(root, "packaging/raspberry-pi", suite);

    fs.mkdirSync(directory);
    fs.writeFileSync(path.join(directory, "Dockerfile"), "FROM scratch\n");
    fs.writeFileSync(path.join(directory, "validate-installed.sh"), "#!/bin/sh\nexit 0\n");
  }

  command("git", ["init", "--initial-branch", "main"], { cwd: root });
  command("git", ["add", "."], { cwd: root });

  fs.mkdirSync(path.join(root, "packaging/apt"));
  const catalogFile = path.join(root, "packaging/apt/native-packages.json");
  fs.writeFileSync(catalogFile, JSON.stringify({ schemaVersion: 2, packages: [] }));
  assert.deepEqual(nativeBuildPlan(root).map(build => build.unchanged), [false, false]);
  for (const build of loadNativeBuilds(root)) {
    command("dpkg", ["--compare-versions", build.version, "gt", priorArchiveVersions[build.suite]]);
    assert.throws(() => validateNativeVersion(root, { ...build, version: priorArchiveVersions[build.suite] }));
  }
  const approved = manifest.map(item => ({
    ...item,
    reuseInputSha256: buildInputFingerprint(root, loadNativeBuilds(root).find(build => build.suite === item.suite)!),
  }));

  fs.writeFileSync(path.join(root, "packaging/apt/native-packages.json"), JSON.stringify({ schemaVersion: 2, packages: approved }));
  assert.equal(nativeBuildPlan(root).length, 2);
  assert.equal(nativeBuildPlan(root, "trixie").length, 1);
  assert.equal(nativeReleasePlan(root, "trixie", undefined, true).tag, manifest[1].sourceRelease);
  assert.throws(() => nativeReleasePlan(root, "trixie", "native-trixie-v9.9.9-1", true), /tag differs/);

  for (const build of loadNativeBuilds(root)) {
    const record = { ...manifest.find(item => item.suite === build.suite)!, reuseInputSha256: buildInputFingerprint(root, build) };

    assert.equal(validateNativeVersion(root, build, record), true);
    assert.equal(validateNativeVersion(root, { ...build, revision: build.revision + 1, version: `${build.upstreamVersion}-${build.revision + 1}` }, record), false);
    assert.throws(() => validateNativeVersion(root, { ...build, version: "0.0.1-1" }, record));

    fs.appendFileSync(path.join(root, build.context, "Dockerfile"), "RUN changed-build-inputs\n");

    assert.throws(() => validateNativeVersion(root, build, record), /require a newer Debian version/);
  }
});

test("native assembly retains exact bytes and rejects checksum and package identity mismatches", () => {
  const root = path.join(temporary, "native-assembly");
  const artifacts = path.join(root, "artifacts");
  const directory = path.join(artifacts, "candidate");
  const destination = path.join(root, "release");
  const build = loadNativeBuilds(process.cwd()).find(item => item.suite === "trixie")!;
  const { item, deb } = fixture(manifest[1], build.version);
  const filename = packageFilename(item);

  fs.mkdirSync(directory, { recursive: true });
  fs.copyFileSync(deb, path.join(directory, filename));
  fs.writeFileSync(path.join(directory, `${build.name}.spdx.json`), "fixture SBOM");
  fs.writeFileSync(path.join(directory, "SHA256SUMS"), `${item.sha256}  ${filename}\n`);

  assembleNativeRelease(build, artifacts, destination);
  assert.equal(sha256(fs.readFileSync(path.join(destination, filename))), item.sha256);

  fs.writeFileSync(path.join(directory, "SHA256SUMS"), `${"0".repeat(64)}  ${filename}\n`);
  assert.throws(() => assembleNativeRelease(build, artifacts, destination), /checksum/);

  const wrongArchitecture = fixture(manifest[1], build.version, "amd64");

  fs.copyFileSync(wrongArchitecture.deb, path.join(directory, filename));
  fs.writeFileSync(path.join(directory, "SHA256SUMS"), `${wrongArchitecture.item.sha256}  ${filename}\n`);
  assert.throws(() => assembleNativeRelease(build, artifacts, destination), /metadata/);
});
