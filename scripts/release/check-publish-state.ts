import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { runTool } from "./run-tool.ts";
import { publicPackage } from "./publishedPackage.ts";

const workspace = process.env.RELEASE_WORKSPACE?.trim();
const manifestPath = process.env.RELEASE_MANIFEST?.trim();

if (!workspace || !manifestPath) {
  throw new Error("RELEASE_WORKSPACE and RELEASE_MANIFEST are required");
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const specification = `${workspace}@${manifest.version}`;

const published = await publicPackage(workspace, manifest.version);
if (!published) {
  console.log("publish_needed=true");
  process.exit(0);
}

// Only pass an exact commit ID to Git, even if the registry client changes.
const publishedGitHead = published.gitHead?.match(/^[a-f0-9]{40}$/)?.[0];
if (!publishedGitHead || typeof published.dist?.integrity !== "string") {
  throw new Error(`${specification} is missing registry gitHead or integrity metadata`);
}

runTool("git", ["cat-file", "-e", `${publishedGitHead}^{commit}`], { stdio: "inherit" });
runTool("git", ["merge-base", "--is-ancestor", publishedGitHead, "HEAD"], {
  stdio: "inherit",
});

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "gaia-npm-rerun-"));

try {
  const registry = path.join(temporary, "published.tgz");

  execFileSync(process.execPath, [path.resolve("scripts/release/download-published-package.ts")], {
    env: { ...process.env, RELEASE_DESTINATION: registry },
    // stdout is the workflow output protocol; child status messages are not outputs.
    stdio: ["ignore", "ignore", "inherit"],
  });
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}

console.log("publish_needed=false");
console.log(`published_git_head=${publishedGitHead}`);
console.log(`published_integrity=${published.dist.integrity}`);
