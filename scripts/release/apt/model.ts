import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const suites = ["bookworm", "trixie"] as const;
export const components = ["main", "testing"] as const;

export type Suite = typeof suites[number];
export type Component = typeof components[number];

export const sourceRepository = "gaia-framework/gaia-device-runtimes";
// Version floors only. These external packages have no source provenance in this repository.
export const priorArchiveVersions = { bookworm: "0.11.4-3", trixie: "0.15.3-1" } as const;

// Our release format is the numeric subset of Debian versions: X.Y.Z-R, no epochs or suffixes.
export function compareNativeVersions(a: string, b: string): number {
  const parts = (version: string) => {
    if (!/^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)-[1-9][0-9]*$/.test(version)) {
      throw new Error("Invalid stable Debian version");
    }
    return version.split(/[.-]/).map(BigInt);
  };
  const left = parts(a);
  const right = parts(b);
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  }
  return 0;
}

export interface NativePackage {
  suite: Suite;
  name: string;
  version: string;
  architecture: "arm64";
  sha256: string;
  gstreamer: string;
  element: string;
  context: string;
  sourceUrl: string;
  sourceSha256: string;
  sourceRelease: string;
  sourceCommit: string;
  sourceWorkflow: "native-release.yml";
  sourceWorkflowRef: string;
  reuseInputSha256: string;
}

export interface CatalogEntry {
  suite: Suite;
  name: string;
  version: string;
  architecture: "arm64";
  sha256: string;
  sourceSha256: string;
  filename: string;
  components: Component[];
}

export interface Catalog {
  schemaVersion: 1;
  packages: CatalogEntry[];
}

export interface NativeManifest {
  schemaVersion: 2;
  packages: NativePackage[];
}

export function sha256(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export function packageFilename(item: Pick<NativePackage, "name" | "version" | "architecture">): string {
  if (!/^gaia-[a-z0-9][a-z0-9+.-]*$/.test(item.name)
    || !/^[0-9][a-zA-Z0-9.+~:-]*$/.test(item.version)
    || item.architecture !== "arm64") {
    throw new Error("Invalid native package identity");
  }

  return `${item.name}_${item.version}_${item.architecture}.deb`;
}

export function loadReviewCatalog(file: string): NativeManifest {
  const value = JSON.parse(fs.readFileSync(file, "utf8"));
  if (value.schemaVersion !== 2 || !Array.isArray(value.packages) || value.packages.length > suites.length) {
    throw new Error("Invalid native approval catalog");
  }

  const expectedNames = {
    bookworm: "gaia-gstreamer-webrtchttp-compat",
    trixie: "gaia-gstreamer-rswebrtc",
  };

  for (const item of value.packages) {
    packageFilename(item);

    const allowedRelease = item.sourceWorkflow === "native-release.yml" && item.sourceRelease === `native-${item.suite}-v${item.version}`;

    if (!allowedRelease || !/^[a-f0-9]{40}$/.test(item.sourceCommit)
      || !["refs/heads/main", `refs/tags/${item.sourceRelease}`].includes(item.sourceWorkflowRef)
      || !/^[a-f0-9]{64}$/.test(item.reuseInputSha256)) {
      throw new Error("Invalid approved source release or signer ref");
    }

    if (!suites.includes(item.suite) || item.name !== expectedNames[item.suite as Suite]
      || compareNativeVersions(item.version, priorArchiveVersions[item.suite as Suite]) <= 0
      || item.context !== `packaging/raspberry-pi/${item.suite}`
      || item.sourceUrl !== nativeCrateUrl(item.suite, item.version.split("-")[0])
      || !/^[a-f0-9]{64}$/.test(item.sourceSha256)
      || !/^[a-f0-9]{64}$/.test(item.sha256)
      || item.gstreamer !== (item.suite === "bookworm" ? "1.22" : "1.26")
      || item.element !== (item.suite === "bookworm" ? "whipsink" : "whipclientsink")) {
      throw new Error("Invalid native package configuration");
    }
  }

  if (new Set(value.packages.map((item: NativePackage) => item.suite)).size !== value.packages.length) {
    throw new Error("Native package suites must be unique");
  }

  return value;
}

export function loadNativeManifest(file: string): NativeManifest {
  const catalog = loadReviewCatalog(file);
  if (catalog.packages.length !== suites.length) {
    throw new Error("Both native suites require reviewed signed releases before distribution");
  }
  return catalog;
}

export function nativeCrateUrl(suite: Suite, upstreamVersion: string): string {
  const crate = suite === "bookworm" ? "gst-plugin-webrtchttp" : "gst-plugin-webrtc";
  return `https://static.crates.io/crates/${crate}/${crate}-${upstreamVersion}.crate`;
}

export function loadManifest(file: string): NativePackage[] {
  return loadNativeManifest(file).packages;
}

export function readCatalog(root: string): Catalog {
  const file = path.join(root, "catalog.json");

  if (!fs.existsSync(file)) {
    return { schemaVersion: 1, packages: [] };
  }

  const value = JSON.parse(fs.readFileSync(file, "utf8"));

  if (value.schemaVersion !== 1 || !Array.isArray(value.packages)) {
    throw new Error("Invalid apt catalog");
  }

  const identities = new Set<string>();

  for (const item of value.packages) {
    const fileName = packageFilename(item);
    const allowedName = item.suite === "bookworm"
      ? "gaia-gstreamer-webrtchttp-compat" : "gaia-gstreamer-rswebrtc";
    const identity = `${item.name}:${item.version}:${item.architecture}`;

    if (!suites.includes(item.suite) || item.name !== allowedName
      || item.filename !== `pool/${item.suite}/${item.name}/${fileName}`
      || !/^[a-f0-9]{64}$/.test(item.sha256)
      || !/^[a-f0-9]{64}$/.test(item.sourceSha256)
      || !Array.isArray(item.components) || item.components.length === 0
      || item.components.some((entry: unknown) => !components.includes(entry as Component))
      || new Set(item.components).size !== item.components.length || identities.has(identity)) {
      throw new Error("Invalid apt catalog entry");
    }

    identities.add(identity);
  }

  return value;
}
