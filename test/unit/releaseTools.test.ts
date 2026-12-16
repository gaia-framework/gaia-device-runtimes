import assert from "node:assert/strict";
import { test } from "node:test";
import { runTool } from "../../scripts/release/run-tool.ts";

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
