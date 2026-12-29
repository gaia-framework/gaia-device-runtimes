import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { runTool } from "./run-tool.ts";
import { loadManifest, type NativeManifest } from "./apt/model.ts";
import { npmPackages } from "./npm-packages.ts";

const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function older(left: string, right: string): boolean {
  const a = left.split(".").map(BigInt);
  const b = right.split(".").map(BigInt);
  const first = a.findIndex((part, i) => part !== b[i]);
  return first >= 0 && a[first] < b[first];
}

// Code examples can contain version headings and generated section names.
function* changelogLines(file: string): Generator<{ line: string; version?: string }> {
  let fence = "";
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !line.slice(marker[0].length).trim()) fence = "";
    } else if (marker) {
      fence = marker[1];
    } else {
      const heading = /^## (\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)\s*$/.exec(line);
      if (heading) {
        yield { line, version: heading[1] };
        continue;
      }
      if (/^### (Major|Minor|Patch) Changes\s*$/.test(line)) continue;
    }
    yield { line };
  }
}

// Changesets writes newest-first version headings. Keep the Markdown in each entry,
// including nested bullets and examples, while dropping generated severity headings.
function packageChanges(file: string, previous: string, current: string): string {
  const entries: string[] = [];
  let collecting = false;
  let foundPrevious = false;
  for (const { line, version } of changelogLines(file)) {
    if (version === previous) {
      foundPrevious = true;
      break;
    }
    if (version === current) collecting = true;
    if (collecting && !version) entries.push(line);
  }
  const changes = entries.join("\n").trim();
  if (!collecting || !foundPrevious || !changes || !older(previous, current)) {
    throw new Error(`Missing or invalid changelog range ${previous} → ${current} in ${file}`);
  }
  return changes;
}

export function platformNotes(root: string, version: string, sha: string, table: string): string {
  if (!versionPattern.test(version)) throw new Error("Expected a stable platform version");
  const git = (...args: string[]) => runTool("git", args, { cwd: root, encoding: "utf8" });
  const previous = git("tag", "--merged", sha, "--sort=-version:refname", "--list", "v[0-9]*")
    .trim().split(/\r?\n/).find(tag => versionPattern.test(tag.slice(1)) && older(tag.slice(1), version));
  // The initial immutable release uses the original table-only format, including on retry.
  if (!previous) {
    if (version === "1.0.0") return table;
    throw new Error("Missing previous reachable platform tag");
  }

  const changes = componentChanges(root, previous, git);
  const file = path.join(root, "docs", "release-notes", `v${version}.md`);
  const extra = existsSync(file) ? readFileSync(file, "utf8").replaceAll("\r\n", "\n").trim() : "";
  if (!changes.length && !extra) changes.push(`Component versions are unchanged since ${previous}.`);
  return ["## What changed", ...changes, extra, "## Component versions", table].filter(Boolean).join("\n\n");
}

function componentChanges(root: string, previous: string, git: (...args: string[]) => string): string[] {
  const changes: string[] = [];
  for (const pkg of Object.values(npmPackages)) {
    const before = JSON.parse(git("show", `${previous}:${pkg.manifest}`)).version;
    const { name, version: after } = JSON.parse(readFileSync(path.join(root, pkg.manifest), "utf8"));
    if (after === before) continue;
    const file = path.join(root, path.dirname(pkg.manifest), "CHANGELOG.md");
    changes.push(`### ${name} (${before} → ${after})\n\n${packageChanges(file, before, after)}`);
  }
  const catalog = "packaging/apt/native-packages.json";
  const before: NativeManifest = JSON.parse(git("show", `${previous}:${catalog}`));
  const nativeChanges: string[] = [];
  for (const item of loadManifest(path.join(root, catalog))) {
    const prior = before.packages.find(p => p.suite === item.suite);
    if (prior?.version === item.version) continue;
    const transition = prior ? `${prior.version} → ${item.version}` : item.version;
    nativeChanges.push(`- ${item.name} (${item.suite}, arm64) · ${transition}`);
  }

  if (nativeChanges.length) changes.push("### Native packages\n\n" + nativeChanges.join("\n"));
  return changes;
}
