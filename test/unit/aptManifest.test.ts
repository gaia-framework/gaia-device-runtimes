import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { loadManifest, loadReviewCatalog, packageFilename, priorArchiveVersions, readCatalog, sourceRepository } from "../../scripts/release/apt/model.ts";
import { verifyReleaseOrigin } from "../../scripts/release/github-release.ts";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { testApprovals } from "../integration/apt/fixtures.ts";

test("build and review may bootstrap one suite at a time; distribution requires both", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "apt-review-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "manifest.json");
  const [bookworm, trixie] = testApprovals();
  const write = (packages: unknown[]) => fs.writeFileSync(file, JSON.stringify({ schemaVersion: 2, packages }));
  for (const items of [[], [bookworm], [trixie]]) {
    write(items);
    assert.deepEqual(loadReviewCatalog(file).packages, items);
    assert.throws(() => loadManifest(file), /Both native suites/);
  }
  write([bookworm, { ...trixie, sourceWorkflowRef: `refs/tags/${trixie.sourceRelease}` }]);
  assert.deepEqual(loadManifest(file).map(item => [item.suite, item.gstreamer, item.element]), [
    ["bookworm", "1.22", "whipsink"], ["trixie", "1.26", "whipclientsink"],
  ]);
  write([bookworm, bookworm]);
  assert.throws(() => loadManifest(file), /unique/);
  for (const override of [
    { sourceCommit: "HEAD" }, { sourceRelease: "raspberry-pi-runtime-v0.1.0-rc.3" }, { sha256: "" },
    { sourceWorkflow: "release.yml" }, { sourceWorkflowRef: "refs/heads/unreviewed" },
    { sourceWorkflowRef: `refs/tags/${trixie.sourceRelease}` }, { reuseInputSha256: undefined },
    { version: priorArchiveVersions.bookworm, sourceRelease: `native-bookworm-v${priorArchiveVersions.bookworm}` },
  ]) {
    write([{ ...bookworm, ...override }]);
    assert.throws(() => loadReviewCatalog(file));
  }
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, packages: [bookworm, trixie] }));
  assert.throws(() => loadManifest(file), /Invalid native approval/);
});

test("release trust pins the workflow, ref, source repository and exact commit", () => {
  const [pkg] = testApprovals();
  const { sourceRelease: tag, sourceCommit: commit } = pkg;
  const prefix = `https://github.com/${sourceRepository}/.github/workflows/native-release.yml@`;
  const origin = (id: string, repo = sourceRepository, sha = commit) => verifyReleaseOrigin({
    _type: "https://in-toto.io/Statement/v1", predicateType: "https://slsa.dev/provenance/v1",
    predicate: {
      runDetails: { builder: { id } },
      buildDefinition: { resolvedDependencies: [{ uri: `git+https://github.com/${repo}@${sha}`, digest: { gitCommit: sha } }] },
    },
  }, tag, commit);
  for (const ref of ["refs/heads/main", `refs/tags/${tag}`]) assert.equal(origin(prefix + ref), prefix + ref);
  for (const ref of [commit, "refs/heads/feature", "refs/tags/unrelated"]) assert.throws(() => origin(prefix + ref));
  const main = prefix + "refs/heads/main";
  assert.throws(() => origin(main.replace(sourceRepository, "fork/gaia-device-runtimes")));
  assert.throws(() => origin(main.replace("native-release.yml", "release.yml")));
  assert.throws(() => origin(main, "fork/gaia-device-runtimes"));
  assert.throws(() => origin(main, sourceRepository, "4".repeat(40)));
});

test("native package and catalog paths cannot escape their approved package family", t => {
  assert.throws(() => packageFilename({ name: "../escape", version: "1", architecture: "arm64" }));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "apt-catalog-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "catalog.json"), JSON.stringify({
    schemaVersion: 1, packages: [{ ...testApprovals()[1], filename: "../escape.deb", components: ["main"] }],
  }));
  assert.throws(() => readCatalog(dir), /catalog entry/);
});

test("publisher refuses an empty archive bootstrap, another repository, or a different signing key before any I/O", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "apt-preserve-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = {
    APT_SITE: path.join(dir, "site"), APT_WORK: path.join(dir, "work"), APT_OPERATION: "publish-testing",
    APT_BOOTSTRAP: "false", APT_REPOSITORY: "gaia-framework/gaia-apt",
    APT_SIGNING_FINGERPRINT: "E21F88CABC881AEFA003D7CCA417F02C189C4BE2",
  };
  const publish = fileURLToPath(new URL("../../scripts/release/apt/publish.ts", import.meta.url));
  for (const [override, message] of [
    [{ APT_BOOTSTRAP: "true" }, /verified previous snapshot/],
    [{ APT_REPOSITORY: "fork/gaia-apt" }, /archive repository or key/],
    [{ APT_SIGNING_FINGERPRINT: "A".repeat(40) }, /archive repository or key/],
  ] as const) {
    assert.throws(() => execFileSync(process.execPath, [publish], {
      env: { ...process.env, ...env, ...override }, stdio: "pipe",
    }), message);
    assert.deepEqual(fs.readdirSync(dir), []);
  }
});
