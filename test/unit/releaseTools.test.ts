import assert from "node:assert/strict";
import { test } from "node:test";
import { compareReleasePaths } from "../../scripts/release/path-order.ts";
import { runTool } from "../../scripts/release/run-tool.ts";

test("release paths keep the original fingerprint order across locales", () => {
  const files = ["src/é", "src/a", "src/Z", "src/_", "src/2", "src/10"];
  assert.deepEqual(files.sort(compareReleasePaths), ["src/10", "src/2", "src/Z", "src/_", "src/a", "src/é"]);
  assert.equal(compareReleasePaths("same", "same"), 0);
});

test("release tooling preserves binary output and explicit command environments", () => {
  const result = runTool(process.execPath, ["-p", "process.env.GAIA_TEST_SETTING"], {
    env: { ...process.env, GAIA_TEST_SETTING: "custom" },
  });
  assert.ok(Buffer.isBuffer(result));
  assert.equal(result.toString().trim(), "custom");
});

test("release tool lookup respects the runner environment", () => {
  if (process.platform !== "linux" || process.env.RUNNER_ENVIRONMENT !== "github-hosted") {
    const inherited = runTool("git", ["--version"], { encoding: "utf8" });
    assert.match(inherited, /^git version /);
    return;
  }
  const env = { ...process.env, PATH: "" };
  for (const tool of ["git", "tar", "gpg", "gh"]) {
    const version = runTool(tool, ["--version"], { env, encoding: "utf8" });
    assert.ok(version.includes(tool), tool);
  }
  const files = runTool("tar", ["-czf", "-", "package.json"], { env });
  assert.equal(runTool("tar", ["-tzf", "-"], { input: files, env, encoding: "utf8" }).trim(), "package.json");
});
