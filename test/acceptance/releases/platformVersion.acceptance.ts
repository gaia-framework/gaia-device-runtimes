import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { verifyVersion } from "../../../scripts/release/platform.ts";

test("only overall release tags advance the main platform version", t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "runtime-gitversion-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (file: string, args: string[]) => execFileSync(file, args, { cwd: root, encoding: "utf8" }).trim();
  const git = (...args: string[]) => run("git", args);
  const verify = (version: string) => {
    const info = JSON.parse(run(process.env.GITVERSION_BIN || "dotnet-gitversion",
      ["/config", "GitVersion.yml", "/nonormalize", "/nocache", "/output", "json"]));
    verifyVersion(version, git("rev-parse", "HEAD"), info);
  };
  git("init", "--quiet", "-b", "main");
  git("config", "user.name", "Runtime release rehearsal");
  git("config", "user.email", "rehearsal@example.test");
  git("config", "commit.gpgsign", "false");
  git("config", "tag.gpgSign", "false");
  copyFileSync("GitVersion.yml", path.join(root, "GitVersion.yml"));
  git("add", "GitVersion.yml");
  git("commit", "-qm", "Initial import");
  verify("1.0.0");
  for (const tag of ["raspberry-pi-runtime-v94.0.0", "native-trixie-v44.7.1-2", "98.9.9"]) git("tag", tag);
  verify("1.0.0");
  git("tag", "v1.0.0");
  verify("1.0.0");
  git("commit", "--allow-empty", "-qm", "Patch");
  verify("1.0.1");
  git("tag", "v1.0.1");
  verify("1.0.1");
  git("commit", "--allow-empty", "-qm", "Feature +semver: minor");
  verify("1.1.0");
  git("tag", "v1.1.0");
  git("commit", "--allow-empty", "-qm", "Breaking change +semver: major");
  verify("2.0.0");
});
