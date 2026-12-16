import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import { npmPackages } from "../../scripts/release/npm-packages.ts";
import { platformNotes } from "../../scripts/release/platform-notes.ts";
import type { NativeManifest } from "../../scripts/release/apt/model.ts";

it("renders all changes since the last reachable platform tag and reproduces the same notes on retry", t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "platform-notes-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const write = (file: string, contents: string) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), contents);
  };
  const pkg = "raspberry-pi-runtime";
  const writePackage = (key: keyof typeof npmPackages, version: string) =>
    write(npmPackages[key].manifest, JSON.stringify({ name: `@gaia-framework/${key}`, version }));
  const log = "packages/raspberry-pi-runtime/CHANGELOG.md";
  const catalogFile = "packaging/apt/native-packages.json";
  const catalog: NativeManifest = JSON.parse(readFileSync(new URL("../../packaging/apt/native-packages.json", import.meta.url), "utf8"));
  const table = "| Component | Version | Install from |";
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.test");
  git("config", "commit.gpgsign", "false");
  git("config", "tag.gpgsign", "false");
  for (const key of Object.keys(npmPackages) as (keyof typeof npmPackages)[]) writePackage(key, "1.0.0");
  write(catalogFile, JSON.stringify(catalog));
  write(log, "## 1.0.0\n\n- Old note.");
  git("add", ".");
  git("commit", "-qm", "baseline");
  const base = git("rev-parse", "HEAD");
  assert.equal(platformNotes(root, "1.0.0", base, table), table);
  assert.throws(() => platformNotes(root, "1.0.1", base, table), /Missing previous/);
  git("tag", "v1.0.0");
  git("tag", "v1.0.1-rc.1");
  git("tag", "device-runtime-host-v1.0.2");
  git("switch", "-qc", "other");
  git("commit", "--allow-empty", "-qm", "unrelated release");
  git("tag", "v1.0.1");
  git("switch", "-q", "main");

  assert.match(platformNotes(root, "1.0.2", base, table), /unchanged since v1\.0\.0/);
  writePackage(pkg, "1.0.2");
  assert.throws(() => platformNotes(root, "1.0.2", base, table), /changelog range/);
  const entries = ["## 1.0.2", "### Patch Changes", "- Latest fix.", "  - Nested detail.",
    "## 1.0.2-rc.1", "- RC fix.", "## 1.0.1", "- Intermediate fix.", "",
    "   ~~~~md", "## 1.0.0", "~~~", "~~~~ extra", "### Minor Changes", "~~~~  ",
    "```md", "## 1.0.0", "```", "## 1.0.0", "- Old note."].join("\r\n");
  write(log, entries);
  const native = catalog.packages.find(p => p.suite === "trixie")!;
  const before = native.version;
  native.version = before.replace(/-\d+$/, "-999");
  native.sourceRelease = `native-trixie-v${native.version}`;
  write(catalogFile, JSON.stringify(catalog));
  write("docs/release-notes/v1.0.2.md", "Camera setup changed.\n\n## Upgrade notes\n\nRestart the publisher.\n");
  git("add", ".");
  git("commit", "-qm", "candidate");
  const sha = git("rev-parse", "HEAD");
  const notes = platformNotes(root, "1.0.2", sha, table);
  for (const text of ["@gaia-framework/raspberry-pi-runtime (1.0.0 → 1.0.2)", "Latest fix.", "  - Nested detail.", "RC fix.", "Intermediate fix.",
    "### Minor Changes", "```md\n## 1.0.0\n```", `${before} → ${native.version}`, "Camera setup changed.", "## Upgrade notes"])
    assert.ok(notes.includes(text), text);
  assert.doesNotMatch(notes, /Old note|### Patch Changes|device-runtime-host|bookworm/);
  assert.ok(notes.endsWith("## Component versions\n\n" + table));
  git("tag", "v1.0.2");
  assert.equal(platformNotes(root, "1.0.2", sha, table), notes);
});
