import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { npmPackages, validateNpmPlan } from "../../../scripts/release/npm-model.ts";
import { npmPublishTargets, prepareNpmRelease } from "../../../scripts/release/prepare-npm-release.ts";
import { packageContentDigest, requireSamePackageContent } from "../../../scripts/release/archive-content.ts";
import { verifyReleasePayloads } from "../../../scripts/release/github-release.ts";
import { sha256 } from "../../../scripts/release/apt/model.ts";
import { releaseSigningIdentity } from "../../../scripts/release/provenance.ts";
import { fetchAfterPublish, publicPackage } from "../../../scripts/release/publishedPackage.ts";
import { checkContribution } from "../../../scripts/ci/check-contribution.ts";
import { packCandidate } from "../../../scripts/release/pack-candidate.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const cli = fileURLToPath(import.meta.resolve("@changesets/cli/bin.js"));

function workspace(directory: string): void {
  fs.mkdirSync(path.join(directory, ".changeset"), { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), JSON.stringify({
    name: "release-fixture", private: true, packageManager: "yarn@4.12.0", workspaces: ["packages/*", "apps/*"],
  }));
  fs.writeFileSync(path.join(directory, "yarn.lock"), "__metadata:\n  version: 8\n");

  for (const [key, definition] of Object.entries(npmPackages)) {
    const file = path.join(directory, definition.manifest);

    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({
      name: `@gaia-framework/${key}`,
      version: key === "arduino-serial-runtime" ? "0.1.0-rc.2" : "0.1.0-rc.3",
      ...(key === "device-runtime-host" ? { dependencies: {
        "@gaia-framework/raspberry-pi-runtime": "workspace:^",
        "@gaia-framework/arduino-serial-runtime": "workspace:^",
      } } : {}),
    }));
  }

  fs.copyFileSync(path.join(root, ".changeset/config.json"), path.join(directory, ".changeset/config.json"));
  fs.writeFileSync(path.join(directory, ".changeset/pre.json"), '{"mode":"pre","tag":"rc"}');

  execFileSync("git", ["init", "--initial-branch", "main"], { cwd: directory, stdio: "pipe" });
  execFileSync("git", ["config", "core.hooksPath", path.join(directory, ".git/disabled-hooks")], { cwd: directory });
  execFileSync("git", ["add", "."], { cwd: directory });
  execFileSync("git", ["-c", "user.name=GAIA fixture", "-c", "user.email=fixture@example.invalid",
    "-c", "commit.gpgSign=false", "commit", "-qm", "Fixture baseline"], { cwd: directory });
}

test("release entrypoint refreshes the lockfile under CI immutable defaults", context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "gaia-release-command-"));

  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  workspace(directory);
  fs.mkdirSync(path.join(directory, ".yarn/releases"), { recursive: true });
  fs.copyFileSync(path.join(root, ".yarn/releases/yarn-4.12.0.cjs"),
    path.join(directory, ".yarn/releases/yarn-4.12.0.cjs"));
  fs.writeFileSync(path.join(directory, ".changeset/pi-fix.md"), '---\n"@gaia-framework/raspberry-pi-runtime": patch\n---\n\nFix Pi behavior.\n');

  execFileSync(process.execPath, [path.join(root, "scripts/release/prepare-npm-release.ts")], {
    cwd: directory,
    env: {
      ...process.env,
      CI: "true",
      YARN_ENABLE_IMMUTABLE_INSTALLS: "true",
      YARN_ENABLE_NETWORK: "0",
      YARN_ENABLE_TELEMETRY: "false",
    },
    stdio: "pipe",
  });

  const lockfile = fs.readFileSync(path.join(directory, "yarn.lock"), "utf8");

  assert.match(lockfile, /@gaia-framework\/device-runtime-host@workspace:apps\/device-runtime-host/);
  assert.deepEqual(npmPublishTargets(directory), { runtimes: ["raspberry-pi-runtime"], host: true });
});

test("real Changesets preserves RC counters, includes the host, handles retries and graduates to stable", context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "gaia-release-plan-"));

  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  workspace(directory);
  fs.writeFileSync(path.join(directory, ".changeset/pi-fix.md"), '---\n"@gaia-framework/raspberry-pi-runtime": patch\n---\n\nFix Pi behavior.\n');

  const plan = prepareNpmRelease(directory, cli)!;

  assert.deepEqual(plan.releases.map(item => [item.key, item.version]), [
    ["raspberry-pi-runtime", "0.1.0-rc.4"],
    ["device-runtime-host", "0.1.0-rc.4"],
  ]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(directory, npmPackages["arduino-serial-runtime"].manifest), "utf8")).version, "0.1.0-rc.2");
  assert.deepEqual(npmPublishTargets(directory), { runtimes: ["raspberry-pi-runtime"], host: true });
  assert.throws(() => validateNpmPlan(directory, { ...plan, releases: plan.releases.slice(0, 1) }), /host/);
  assert.throws(() => validateNpmPlan(directory, { ...plan, releases: [{ ...plan.releases[0], from: "0.1.0-rc.4" }] }), /strictly newer/);
  assert.equal(prepareNpmRelease(directory, cli), undefined);

  execFileSync(process.execPath, [cli, "pre", "exit"], { cwd: directory, stdio: "pipe" });

  const stable = prepareNpmRelease(directory, cli)!;

  assert.ok(stable.releases.every(item => item.version === "0.1.0"));
  assert.equal(stable.releases.length, 3);
});

test("empty release notes consume no runtime versions", context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "gaia-empty-release-"));

  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  workspace(directory);
  fs.writeFileSync(path.join(directory, ".changeset/docs.md"), "---\n---\n\nDocumentation only.\n");

  assert.equal(prepareNpmRelease(directory, cli), undefined);
  assert.equal(fs.existsSync(path.join(directory, ".changeset/release-plan.json")), false);
  assert.deepEqual(npmPublishTargets(directory), { runtimes: [], host: false });
});

test("host-only and dual-runtime plans release only the needed packages", context => {
  for (const keys of [["device-runtime-host"], ["raspberry-pi-runtime", "arduino-serial-runtime"]]) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "gaia-release-selection-"));

    context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    workspace(directory);
    fs.writeFileSync(path.join(directory, ".changeset/fix.md"),
      `---\n${keys.map(key => `"@gaia-framework/${key}": patch`).join("\n")}\n---\n\nFix selected packages.\n`);

    const plan = prepareNpmRelease(directory, cli)!;

    assert.deepEqual(plan.releases.map(item => item.key), keys.length === 1
      ? ["device-runtime-host"] : ["raspberry-pi-runtime", "arduino-serial-runtime", "device-runtime-host"]);
    assert.equal(plan.releases.find(item => item.key === "device-runtime-host")!.version, "0.1.0-rc.4");
    assert.deepEqual(npmPublishTargets(directory), {
      runtimes: keys.filter(key => key !== "device-runtime-host"), host: true,
    });
  }
});

test("signing identity follows the release job rather than a reusable workflow caller", () => {
  const repository = "gaia-framework/gaia-device-runtimes";
  const workflow = `${repository}/.github/workflows/release.yml@refs/heads/main`;

  assert.equal(releaseSigningIdentity(repository, { job_workflow_ref: workflow }), `https://github.com/${workflow}`);
  assert.throws(() => releaseSigningIdentity(repository, {}), /signing job identity/);
  assert.throws(() => releaseSigningIdentity(repository, {
    job_workflow_ref: `${repository}/.github/workflows/release-plan.yml@refs/heads/main`,
  }), /signing job identity/);
  assert.throws(() => releaseSigningIdentity(repository, { job_workflow_ref: `another/${workflow}` }), /signing job identity/);
});

test("the reviewed initial stable plan works without pending Changesets or a prior tag", context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "gaia-initial-plan-"));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  workspace(directory);
  fs.unlinkSync(path.join(directory, ".changeset/pre.json"));
  assert.throws(() => npmPublishTargets(directory, true), /No reviewed/);
  const releases = Object.entries(npmPackages).map(([key, definition]) => {
    const file = path.join(directory, definition.manifest);
    const manifest = { ...JSON.parse(fs.readFileSync(file, "utf8")), version: "1.0.0",
      publishConfig: { access: "public" }, repository: { type: "git", url: "git+https://github.com/gaia-framework/gaia-device-runtimes.git" } };
    fs.writeFileSync(file, JSON.stringify(manifest));
    return { key, name: manifest.name, from: "0.0.0", version: manifest.version };
  });
  fs.writeFileSync(path.join(directory, ".changeset/release-plan.json"), JSON.stringify({ schemaVersion: 1, releases }));
  assert.equal(prepareNpmRelease(directory, cli), undefined);
  assert.deepEqual(npmPublishTargets(directory, true), { runtimes: ["raspberry-pi-runtime", "arduino-serial-runtime"], host: true });

  const yarn = ".yarn/releases/yarn-4.12.0.cjs";
  fs.mkdirSync(path.join(directory, ".yarn/releases"), { recursive: true });
  fs.copyFileSync(path.join(root, yarn), path.join(directory, yarn));
  execFileSync(process.execPath, [yarn, "install", "--no-immutable"], { cwd: directory, stdio: "pipe",
    env: { ...process.env, YARN_ENABLE_NETWORK: "0" } });
  const manifest = path.join(directory, npmPackages["device-runtime-host"].manifest);
  const original = fs.readFileSync(manifest);
  // Run as a separate process so hosted CI's GITHUB_SHA does not identify the fixture.
  execFileSync(process.execPath, [path.join(root, "scripts/release/pack-candidate.ts")], { cwd: directory, stdio: "pipe",
    env: { ...process.env, REQUESTED_PACKAGE: "device-runtime-host", GITHUB_SHA: "" } });
  assert.deepEqual(fs.readFileSync(manifest), original);
  const packed = JSON.parse(execFileSync("tar", ["-xOf", path.join(directory, "out/npm-candidate.tgz"), "package/package.json"], { encoding: "utf8" }));
  assert.equal(packed.dependencies["@gaia-framework/raspberry-pi-runtime"], "^1.0.0");
  assert.equal(packed.gitHead, execFileSync("git", ["rev-parse", "HEAD"], { cwd: directory, encoding: "utf8" }).trim());
  fs.writeFileSync(manifest, JSON.stringify({ ...JSON.parse(original.toString()), publishConfig: { access: "restricted" } }));
  assert.throws(() => packCandidate("device-runtime-host", directory), /public workspace/);
});

test("post-publish verification waits only for missing registry files and eventually stops", async () => {
  for (const [statuses, expected, waits] of [
    [[404, 404, 200], 200, 2], [[403], 403, 0], [[500], 500, 0], [[404], 404, 40],
  ] as const) {
    let pauses = 0;
    const response = await fetchAfterPublish("https://registry.npmjs.org/example", undefined,
      async () => new Response(null, { status: statuses[Math.min(pauses, statuses.length - 1)] }),
      async () => { pauses++; });
    assert.equal(response.status, expected);
    assert.equal(pauses, waits);
  }
});

test("only an exact anonymous registry 404 permits a new publication", async () => {
  const name = "@gaia-framework/device-runtime-host", version = "1.0.0";
  const get = (response: Response) => publicPackage(name, version, async (url, options) => {
    assert.equal(String(url), "https://registry.npmjs.org/%40gaia-framework%2Fdevice-runtime-host/1.0.0");
    assert.deepEqual(options, { redirect: "error" });
    return response;
  });
  assert.equal(await get(new Response(null, { status: 404 })), undefined);
  for (const status of [401, 403, 429, 500]) await assert.rejects(get(new Response(null, { status })), /lookup failed/);
  const metadata = { name, version, gitHead: "a".repeat(40), dist: {
    integrity: "sha512-" + Buffer.alloc(64).toString("base64"), tarball: "https://registry.npmjs.org/archive.tgz",
  } };
  assert.deepEqual(await get(Response.json(metadata)), metadata);
  for (const bad of [null, {}, { ...metadata, name: "other" }, { ...metadata, version: "0.0.0" },
    { ...metadata, gitHead: "a".repeat(40) + "\nforged=true" },
    { ...metadata, dist: { ...metadata.dist, integrity: metadata.dist.integrity + "\nforged=true" } },
    { ...metadata, gitHead: "--help" }, { ...metadata, gitHead: "main" }, { ...metadata, dist: {} }]) {
    await assert.rejects(get(Response.json(bad)), /Registry metadata/);
  }
});

test("contribution checks scan merge-base additions, not the checkout or credential examples", context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "gaia-pr-diff-"));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  workspace(directory);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: directory, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const commit = (file: string, content: string) => {
    fs.writeFileSync(path.join(directory, file), content);
    git("add", file);
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgSign=false", "commit", "-qm", "fixture");
    return git("rev-parse", "HEAD");
  };
  const token = "ghp_" + "a".repeat(36);
  const ancestor = commit("old.txt", token + "\n");
  const base = commit("base-only.txt", token + "\n");
  git("switch", "-c", "pr", ancestor);
  const clean = commit("config.txt", '//registry.npmjs.org/:_authToken=${NPM_TOKEN}\ngithub_pat_example\n');
  assert.doesNotThrow(() => checkContribution(base, clean, directory));
  const unsafe = commit("config.txt", "++ b/" + token + "\n");
  assert.throws(() => checkContribution(base, unsafe, directory), /Potential credential/);
  const whitespace = commit("config.txt", "trailing space \n");
  assert.throws(() => checkContribution(base, whitespace, directory), /whitespace/);

  // The workflow runs a standalone copy of the base branch checker.
  const checker = path.join(directory, "check-contribution.ts");
  fs.copyFileSync(path.join(root, "scripts/ci/check-contribution.ts"), checker);
  const env = { ...process.env };
  if (process.platform === "linux" && env.RUNNER_ENVIRONMENT === "github-hosted") env.PATH = directory;
  const check = (head: string) => execFileSync(process.execPath, [checker, base, head], {
    cwd: directory, env, stdio: "pipe",
  });
  for (const ref of ["--help", "HEAD", clean.slice(1), clean + "\n", clean + "^"]) {
    assert.throws(() => checkContribution(ref, clean, directory), /exact PR commit IDs/);
    assert.throws(() => check(ref), /exact PR commit IDs/);
  }
  assert.doesNotThrow(() => check(clean));
  assert.throws(() => check(unsafe), /Potential credential/);
  assert.throws(() => check(whitespace), /whitespace/);
});

test("package retry comparison ignores compression metadata but catches dependency and implementation changes", context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "gaia-archive-digest-"));

  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.mkdirSync(path.join(directory, "package"));

  const manifest = { name: "@gaia-framework/device-runtime-host", version: "0.1.0-rc.3", dependencies: { runtime: "^0.1.0-rc.3" } };
  const pack = (name: string) => {
    const archive = path.join(directory, name);

    execFileSync("tar", ["-czf", archive, "-C", directory, "package"]);

    return archive;
  };

  fs.writeFileSync(path.join(directory, "package/package.json"), JSON.stringify(manifest));
  fs.writeFileSync(path.join(directory, "package/index.js"), "export const value = 1;\n");

  const original = pack("original.tgz");

  fs.writeFileSync(path.join(directory, "package/package.json"), JSON.stringify({ ...manifest, gitHead: "a".repeat(40) }, null, 2));
  assert.equal(packageContentDigest(original), packageContentDigest(pack("same.tgz")));

  fs.writeFileSync(path.join(directory, "package/package.json"), JSON.stringify({ ...manifest, dependencies: { runtime: "^0.1.0-rc.4" } }));
  assert.throws(() => requireSamePackageContent(pack("dependency.tgz"), original), /different package contents/);

  fs.writeFileSync(path.join(directory, "package/package.json"), JSON.stringify(manifest));
  fs.writeFileSync(path.join(directory, "package/index.js"), "export const value = 2;\n");
  assert.throws(() => requireSamePackageContent(pack("changed.tgz"), original), /different package contents/);
});

test("immutable release verification rejects changed, missing and unattested payloads", context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "gaia-release-assets-"));

  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  const payload = Buffer.from("approved package");
  const digest = sha256(payload);

  fs.writeFileSync(path.join(directory, "runtime.tgz"), payload);
  fs.writeFileSync(path.join(directory, "provenance.intoto.json"), JSON.stringify({ subject: [{ name: "runtime.tgz", digest: { sha256: digest } }] }));
  fs.writeFileSync(path.join(directory, "provenance.sigstore.json"), "fixture: signature verification is separate");
  fs.writeFileSync(path.join(directory, "SHA256SUMS"), `${digest}  runtime.tgz\n`);

  verifyReleasePayloads(directory, new Map([["runtime.tgz", digest]]));
  assert.throws(() => verifyReleasePayloads(directory, new Map([["runtime.tgz", "0".repeat(64)]])), /different immutable/);

  fs.writeFileSync(path.join(directory, "unattested.txt"), "unexpected");
  assert.throws(() => verifyReleasePayloads(directory, new Map([["runtime.tgz", digest]])), /unattested/);
  fs.unlinkSync(path.join(directory, "unattested.txt"));
  fs.writeFileSync(path.join(directory, "runtime.tgz"), "modified");
  assert.throws(() => verifyReleasePayloads(directory, new Map([["runtime.tgz", digest]])), /signed provenance/);
});
