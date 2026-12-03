import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadManifest, packageFilename } from "./apt/model.ts";
import type { PublishedPackage } from "./publishedPackage.ts";
import { platformNotes } from "./platform-notes.ts";
import { npmPackages } from "./npm-packages.ts";

const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
export const repository = "gaia-framework/gaia-device-runtimes";

function git(...args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

export function verifyVersion(version: string, sha: string, result: { BranchName: string; Sha: string; SemVer: string }): void {
  if (!stable.test(version) || !/^[a-f0-9]{40}$/.test(sha) ||
      result.BranchName !== "main" || result.Sha !== sha || result.SemVer !== version) {
    throw new Error(`GitVersion returned ${result.SemVer} on ${result.BranchName} at ${result.Sha}; expected ${version} on main at ${sha}`);
  }
}

function releaseAsset(tag: string, filename: string, expectedCommit: string, allowReusedPackage = false): string {
  const commit = git("rev-parse", "--verify", `refs/tags/${tag}^{commit}`);
  git("merge-base", "--is-ancestor", commit, "HEAD");
  if (allowReusedPackage) git("merge-base", "--is-ancestor", expectedCommit, commit);
  else if (commit !== expectedCommit) throw new Error(`Source mismatch for ${tag}`);
  const release = JSON.parse(execFileSync("gh", ["release", "view", tag, "--repo", repository,
    "--json", "isDraft,isPrerelease,assets"], { encoding: "utf8" }));
  const asset = release.assets.find((item: { name: string }) => item.name === filename);
  if (release.isDraft !== false || release.isPrerelease !== false || !/^sha256:[0-9a-f]{64}$/.test(asset?.digest ?? "")) {
    throw new Error(`Expected a stable release with a verified digest for ${tag}/${filename}`);
  }
  return asset.digest;
}

async function download(url: string): Promise<Response> {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response;
}

export async function componentNotes(root = ".", getAsset = releaseAsset, get = download): Promise<string> {
  const rows = ["| Component | Version | Install from |", "| --- | --- | --- |"];
  const releases = `https://github.com/${repository}/releases/tag`;
  for (const [key, pkg] of Object.entries(npmPackages)) {
    const { name, version } = JSON.parse(readFileSync(path.join(root, pkg.manifest), "utf8"));
    if (name !== `@gaia-framework/${key}` || !stable.test(version)) {
      throw new Error(`Expected a stable package version for ${key}`);
    }
    const tag = `${key}-v${version}`;
    const response = await get(`https://registry.npmjs.org/${encodeURIComponent(name)}/${version}`);
    const metadata = await response.json() as PublishedPackage & { name?: string };
    if (metadata.name !== name || metadata.version !== version || typeof metadata.gitHead !== "string" || !/^[a-f0-9]{40}$/.test(metadata.gitHead)) {
      throw new Error(`Unexpected published identity for ${name}@${version}`);
    }
    const url = new URL(metadata.dist?.tarball ?? "");
    if (url.origin !== "https://registry.npmjs.org") throw new Error("Unexpected npm tarball origin");
    const bytes = Buffer.from(await (await get(url.href)).arrayBuffer());
    const integrity = "sha512-" + createHash("sha512").update(bytes).digest("base64");
    const digest = "sha256:" + createHash("sha256").update(bytes).digest("hex");
    if (integrity !== metadata.dist?.integrity || digest !== getAsset(tag, pkg.archive, metadata.gitHead, true)) {
      throw new Error(`Published tarball differs from the release for ${tag}`);
    }
    rows.push(`| ${name} | [${version}](${releases}/${tag}) | [npm](https://www.npmjs.com/package/${name}/v/${version}) |`);
  }
  for (const item of loadManifest(path.join(root, "packaging/apt/native-packages.json"))) {
    if (getAsset(item.sourceRelease, packageFilename(item), item.sourceCommit) !== `sha256:${item.sha256}`) {
      throw new Error(`Native release differs from the approved catalog for ${item.suite}`);
    }
    rows.push(`| ${item.name} (${item.suite}, arm64) | [${item.version}](${releases}/${item.sourceRelease}) | [APT main](https://gaia-framework.github.io/gaia-apt/) |`);
  }
  return rows.join("\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [version, reviewedSha, versionFile] = process.argv.slice(2);
  if (git("rev-parse", "HEAD") !== reviewedSha) throw new Error("Review SHA differs from checkout");
  verifyVersion(version, reviewedSha, JSON.parse(readFileSync(versionFile, "utf8")));
  console.log(platformNotes(".", version, reviewedSha, await componentNotes()));
}
