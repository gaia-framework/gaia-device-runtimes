import { createHash } from "node:crypto";
import { compareReleasePaths } from "./path-order.ts";
import { runTool } from "./run-tool.ts";

function canonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, canonicalJson(item)]));
  }

  return value;
}

export function packageContentDigest(archive: string): string {
  const listing = runTool("tar", ["-tzf", archive], { encoding: "utf8" }).trim().split(/\r?\n/);
  const kinds = runTool("tar", ["-tvzf", archive], { encoding: "utf8" }).trim().split(/\r?\n/);

  if (listing.length !== kinds.length || kinds.some(line => !/^[d-]/.test(line))) {
    throw new Error("Package archives may contain only regular files and directories");
  }

  const files = listing.filter(name => !name.endsWith("/"));

  if (!files.includes("package/package.json") || new Set(files).size !== files.length
    || listing.some(name => !name.startsWith("package/") || name.includes("\\") || name.split("/").includes(".."))) {
    throw new Error("Invalid npm package archive paths");
  }

  const hash = createHash("sha256");

  for (const file of files.sort(compareReleasePaths)) {
    let content = runTool("tar", ["-xOf", archive, file], { maxBuffer: 16 * 1024 * 1024 });

    if (file === "package/package.json") {
      const manifest = JSON.parse(content.toString("utf8"));

      // Registry source metadata is verified separately; it is not package code.
      delete manifest.gitHead;
      content = Buffer.from(JSON.stringify(canonicalJson(manifest)));
    }

    hash.update(`${file}\0${content.length}\0`).update(content);
  }

  return hash.digest("hex");
}

export function requireSamePackageContent(candidate: string, published: string): void {
  if (packageContentDigest(candidate) !== packageContentDigest(published)) {
    throw new Error("Published npm version has different package contents; prepare a new version");
  }
}
