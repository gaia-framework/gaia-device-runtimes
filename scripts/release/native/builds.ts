import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { compareReleasePaths } from "../path-order.ts";
import { runTool } from "../run-tool.ts";
import { compareNativeVersions, nativeCrateUrl, priorArchiveVersions, suites, type NativePackage, type Suite } from "../apt/model.ts";

export interface NativeBuild {
  suite: Suite;
  name: string;
  upstreamVersion: string;
  revision: number;
  version: string;
  architecture: "arm64";
  gstreamer: string;
  element: string;
  context: string;
  sourceUrl: string;
  sourceSha256: string;
}

export function loadNativeBuilds(root: string, commit?: string): NativeBuild[] {
  if (commit && !/^[a-f0-9]{40}$/.test(commit)) throw new Error("Expected an exact native source commit");

  const content = commit
    ? runTool("git", ["show", `${commit}:packaging/raspberry-pi/native-builds.json`], { cwd: root, encoding: "utf8" })
    : fs.readFileSync(path.join(root, "packaging/raspberry-pi/native-builds.json"), "utf8");
  const value = JSON.parse(content);

  if (value.schemaVersion !== 1 || !Array.isArray(value.packages) || value.packages.length !== suites.length) {
    throw new Error("Expected the two native build definitions");
  }

  const seen = new Set<Suite>();

  return value.packages.map((item: NativeBuild) => {
    const expected = item.suite === "bookworm"
      ? ["gaia-gstreamer-webrtchttp-compat", "1.22", "whipsink"]
      : ["gaia-gstreamer-rswebrtc", "1.26", "whipclientsink"];

    if (!suites.includes(item.suite) || seen.has(item.suite) || item.name !== expected[0]
      || item.gstreamer !== expected[1] || item.element !== expected[2] || item.architecture !== "arm64"
      || !/^[0-9]+\.[0-9]+\.[0-9]+$/.test(item.upstreamVersion)
      || !Number.isSafeInteger(item.revision) || item.revision < 1 || item.revision > 1_000_000
      || item.context !== `packaging/raspberry-pi/${item.suite}`
      || item.sourceUrl !== nativeCrateUrl(item.suite, item.upstreamVersion)
      || !/^[a-f0-9]{64}$/.test(item.sourceSha256)) {
      throw new Error("Invalid native build definition");
    }

    seen.add(item.suite);

    // Keep this canonical order stable for the reviewed reuse fingerprint.
    return {
      suite: item.suite, name: item.name, upstreamVersion: item.upstreamVersion, revision: item.revision,
      version: `${item.upstreamVersion}-${item.revision}`, architecture: item.architecture,
      gstreamer: item.gstreamer, element: item.element, context: item.context,
      sourceUrl: item.sourceUrl, sourceSha256: item.sourceSha256,
    };
  });
}

export function buildInputFingerprint(root: string, build: NativeBuild, commit?: string): string {
  if (commit && !/^[a-f0-9]{40}$/.test(commit)) throw new Error("Expected an exact native source commit");

  const listing = commit ? ["ls-tree", "-r", "--name-only", commit, "--", build.context] : ["ls-files", "--", build.context];
  const files = runTool("git", listing, { cwd: root, encoding: "utf8" })
    .trim().split(/\r?\n/).filter(Boolean).sort(compareReleasePaths);

  if (!files.includes(`${build.context}/Dockerfile`) || !files.includes(`${build.context}/validate-installed.sh`)) {
    throw new Error("Native build inputs must be tracked before release");
  }

  const hash = createHash("sha256").update(JSON.stringify(build));

  for (const file of files) {
    if (commit) {
      const content = runTool("git", ["show", `${commit}:${file}`], { cwd: root, encoding: "utf8" });

      hash.update(`\0${file}\0`).update(content.replace(/\r\n/g, "\n"));

      continue;
    }

    const absolute = path.join(root, file);

    if (!fs.lstatSync(absolute).isFile()) throw new Error("Native build inputs must be regular files");

    hash.update(`\0${file}\0`).update(fs.readFileSync(absolute, "utf8").replace(/\r\n/g, "\n"));
  }

  return hash.digest("hex");
}

export function validateNativeVersion(root: string, build: NativeBuild, approved?: NativePackage): boolean {
  if (approved && build.version === approved.version) {
    if (buildInputFingerprint(root, build) !== approved.reuseInputSha256) {
      throw new Error("Changed native build inputs require a newer Debian version");
    }

    return true;
  }

  if (compareNativeVersions(build.version, approved?.version ?? priorArchiveVersions[build.suite]) <= 0) {
    throw new Error("Native build requires a newer Debian version");
  }

  return false;
}
