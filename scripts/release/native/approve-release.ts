import fs from "node:fs";
import path from "node:path";
import { downloadVerifiedRelease } from "../github-release.ts";
import { command } from "../apt/repository.ts";
import { loadReviewCatalog, priorArchiveVersions, sha256, type NativePackage } from "../apt/model.ts";
import { buildInputFingerprint, loadNativeBuilds } from "./builds.ts";
import { assertNativeSubjects } from "./assets.ts";

const tag = process.env.NATIVE_TAG;
const match = tag?.match(/^native-(bookworm|trixie)-v([0-9]+\.[0-9]+\.[0-9]+-[1-9][0-9]*)$/);

if (!tag || !match) throw new Error("Expected an exact native package release tag");

command("git", ["fetch", "origin", `refs/tags/${tag}:refs/tags/${tag}`]);
const commit = command("git", ["rev-parse", `${tag}^{commit}`]).trim();

command("git", ["fetch", "origin", "main"]);
command("git", ["merge-base", "--is-ancestor", commit, "origin/main"]);

const root = process.cwd();
const build = loadNativeBuilds(root, commit).find(item => item.suite === match[1])!;

if (build.version !== match[2]) throw new Error("Native tag differs from its committed build definition");

const file = path.join(root, "packaging/apt/native-packages.json");
const catalog = loadReviewCatalog(file);
const index = catalog.packages.findIndex(item => item.suite === build.suite);
const previous = catalog.packages[index];

if (previous?.sourceRelease === tag && previous.sourceCommit === commit) {
  console.log("The native release is already approved");
  process.exit(0);
}

command("dpkg", ["--compare-versions", build.version, "gt", previous?.version ?? priorArchiveVersions[build.suite]]);

const directory = path.resolve(process.env.RUNNER_TEMP ?? "out", "native-approval");

if (!downloadVerifiedRelease(tag, directory)) throw new Error("Publish the signed native release before approving it");

const filename = `${build.name}_${build.version}_arm64.deb`;
const statement = JSON.parse(fs.readFileSync(path.join(directory, "provenance.intoto.json"), "utf8"));
assertNativeSubjects(statement, filename);
const identity: string = statement.predicate.runDetails.builder.id;
const sourceWorkflowRef = identity.slice(identity.indexOf("@") + 1);

if (!["refs/heads/main", `refs/tags/${tag}`].includes(sourceWorkflowRef)) throw new Error("Unexpected native signer ref");

const metadata = command("dpkg-deb", ["--field", path.join(directory, filename), "Package", "Version", "Architecture"]);

for (const field of [`Package: ${build.name}`, `Version: ${build.version}`, "Architecture: arm64"]) {
  if (!metadata.split(/\r?\n/).includes(field)) throw new Error("Native release metadata differs from its build definition");
}

const { upstreamVersion: _upstream, revision: _revision, ...identityFields } = build;
const approved: NativePackage = {
  ...identityFields,
  sha256: sha256(fs.readFileSync(path.join(directory, filename))),
  sourceRelease: tag,
  sourceCommit: commit,
  sourceWorkflow: "native-release.yml",
  sourceWorkflowRef,
  reuseInputSha256: buildInputFingerprint(root, build, commit),
};

if (previous) catalog.packages[index] = approved;
else catalog.packages.push(approved);
catalog.packages.sort((a, b) => a.suite.localeCompare(b.suite));
fs.writeFileSync(file, `${JSON.stringify(catalog, null, 2)}\n`);
loadReviewCatalog(file);
