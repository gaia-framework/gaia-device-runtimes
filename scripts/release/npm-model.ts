import fs from "node:fs";
import path from "node:path";
import { gt, valid } from "semver";

import { npmPackages } from "./npm-packages.ts";
export { npmPackages } from "./npm-packages.ts";

export type PackageKey = keyof typeof npmPackages;

export interface NpmRelease {
  key: PackageKey;
  name: string;
  from: string;
  version: string;
}

export interface NpmReleasePlan {
  schemaVersion: 1;
  releases: NpmRelease[];
}

export function packageVersions(root: string): Map<PackageKey, string> {
  return new Map((Object.keys(npmPackages) as PackageKey[]).map(key => {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, npmPackages[key].manifest), "utf8"));

    if (manifest.name !== `@gaia-framework/${key}` || !valid(manifest.version)) {
      throw new Error(`Invalid npm package identity: ${key}`);
    }

    return [key, manifest.version];
  }));
}

export function validateNpmPlan(root: string, value: NpmReleasePlan): NpmReleasePlan {
  if (value.schemaVersion !== 1 || !Array.isArray(value.releases) || value.releases.length === 0) {
    throw new Error("Expected a nonempty generated npm release plan");
  }

  const versions = packageVersions(root);
  const seen = new Set<string>();

  for (const release of value.releases) {
    if (!Object.hasOwn(npmPackages, release.key) || seen.has(release.key)
      || release.name !== `@gaia-framework/${release.key}`
      || !valid(release.from) || !valid(release.version) || !gt(release.version, release.from)
      || versions.get(release.key) !== release.version) {
      throw new Error("Release plan must match unique, strictly newer package manifests");
    }

    seen.add(release.key);
  }

  if ([...seen].some(key => key !== "device-runtime-host") && !seen.has("device-runtime-host")) {
    throw new Error("A bundled runtime release must include the consuming host");
  }

  return value;
}
