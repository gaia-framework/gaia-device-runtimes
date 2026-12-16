import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runTool } from "./run-tool.ts";
import { npmPackages, type PackageKey } from "./npm-model.ts";

export function packCandidate(key: PackageKey, root = process.cwd()): void {
  if (!Object.hasOwn(npmPackages, key)) throw new Error("Unknown release workspace");
  const manifestPath = path.join(root, npmPackages[key].manifest);
  const original = fs.readFileSync(manifestPath);
  const manifest = JSON.parse(original.toString("utf8"));
  if (manifest.name !== `@gaia-framework/${key}` || manifest.private || manifest.publishConfig?.access !== "public"
    || manifest.repository?.url !== "git+https://github.com/gaia-framework/gaia-device-runtimes.git") {
    throw new Error("Release requires the official public workspace manifest");
  }
  const gitHead = runTool("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  if (!/^[a-f0-9]{40}$/.test(gitHead) || (process.env.GITHUB_SHA && process.env.GITHUB_SHA !== gitHead)) {
    throw new Error("Checkout does not match the release commit");
  }
  const candidate = path.join(root, "out/npm-candidate.tgz");
  fs.mkdirSync(path.dirname(candidate), { recursive: true });
  try {
    // npm publishes a tarball as-is; supply its source identity before Yarn resolves workspace ranges.
    fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, gitHead }));
    execFileSync(process.execPath, [path.join(root, ".yarn/releases/yarn-4.12.0.cjs"),
      "workspace", manifest.name, "pack", "--out", candidate], { cwd: root, stdio: "inherit" });
  } finally {
    fs.writeFileSync(manifestPath, original);
  }
  const packed = JSON.parse(runTool("tar", ["-xOf", candidate, "package/package.json"], { encoding: "utf8" }));
  if (packed.name !== manifest.name || packed.version !== manifest.version || packed.gitHead !== gitHead
    || Object.values(packed.dependencies ?? {}).some(range => String(range).startsWith("workspace:"))) {
    throw new Error("Invalid packed workspace identity or unresolved runtime dependency");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  packCandidate(process.env.REQUESTED_PACKAGE as PackageKey);
}
