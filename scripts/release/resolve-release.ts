import { execFileSync } from "node:child_process";
import fs from "node:fs";

import { npmPackages, validateNpmPlan, type PackageKey } from "./npm-model.ts";

const packages = Object.fromEntries(Object.entries(npmPackages).map(([key, definition]) => [
  key, { ...definition, workspace: `@gaia-framework/${key}` },
])) as Record<PackageKey, { manifest: string; archive: string; workspace: string }>;

const pushedTag = process.env.GITHUB_REF_TYPE === "tag" ? process.env.GITHUB_REF_NAME : undefined;
const requested = process.env.REQUESTED_PACKAGE?.trim();

const packageKeys = Object.keys(packages) as PackageKey[];
const packageKey = pushedTag
  ? packageKeys.find(candidate => pushedTag.startsWith(`${candidate}-v`))
  : packageKeys.find(candidate => candidate === requested);

if (!packageKey) throw new Error("Unable to resolve release package");

const definition = packages[packageKey];
const manifest = JSON.parse(fs.readFileSync(definition.manifest, "utf8"));
if (process.env.REQUIRE_RELEASE_PLAN === "true") {
  const plan = validateNpmPlan(process.cwd(), JSON.parse(fs.readFileSync(".changeset/release-plan.json", "utf8")));
  if (!plan.releases.some(item => item.key === packageKey)) throw new Error("Package is not in the reviewed release plan");
}
const expectedTag = `${packageKey}-v${manifest.version}`;
if (pushedTag && pushedTag !== expectedTag) {
  throw new Error(`Tag ${pushedTag} does not match ${definition.workspace}@${manifest.version}`);
}

const prerelease = manifest.version.includes("-");
if (!prerelease || process.env.REQUIRE_RELEASE_PLAN === "true") {
  execFileSync("git", ["fetch", "origin", "main"], { stdio: "inherit" });
  execFileSync("git", ["merge-base", "--is-ancestor", "HEAD", "origin/main"], { stdio: "inherit" });
}

console.log(`package_key=${packageKey}`);
console.log(`workspace=${definition.workspace}`);
console.log(`manifest=${definition.manifest}`);
console.log(`archive=${definition.archive}`);
console.log(`tag=${expectedTag}`);
console.log(`npm_tag=${prerelease ? "next" : "latest"}`);
console.log(`prerelease=${prerelease}`);
