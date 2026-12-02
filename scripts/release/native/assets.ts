import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadNativeManifest, loadReviewCatalog, packageFilename, sha256, sourceRepository, type NativePackage } from "../apt/model.ts";
import { command } from "../apt/repository.ts";
import { downloadVerifiedRelease, verifyReleaseOrigin } from "../github-release.ts";
import { buildInputFingerprint, loadNativeBuilds, type NativeBuild } from "./builds.ts";

export function verifyNativeAssets(item: NativePackage, directory: string): void {
  const provenanceFile = path.join(directory, "provenance.intoto.json");

  const provenance = JSON.parse(fs.readFileSync(provenanceFile, "utf8"));
  assertNativeSubjects(provenance, packageFilename(item));
  const identity = verifyReleaseOrigin(provenance, item.sourceRelease, item.sourceCommit);
  if (identity !== `https://github.com/${sourceRepository}/.github/workflows/${item.sourceWorkflow}@${item.sourceWorkflowRef}`) {
    throw new Error("Source release signer differs from the reviewed catalog");
  }
  command("cosign", ["verify-blob", "--bundle", path.join(directory, "provenance.sigstore.json"),
    "--certificate-identity", identity, "--certificate-oidc-issuer", "https://token.actions.githubusercontent.com", provenanceFile]);

  for (const filename of [packageFilename(item), `${packageFilename(item)}.spdx.json`]) {
    const bytes = fs.readFileSync(path.join(directory, filename));
    const digest = sha256(bytes);

    if ((filename.endsWith(".deb") && digest !== item.sha256)
      || !provenance.subject?.some((subject: { name: string; digest?: { sha256?: string } }) =>
        subject.name === filename && subject.digest?.sha256 === digest)) {
      throw new Error("Native release payload is not covered by its approved provenance");
    }
  }
}

export function assertNativeSubjects(statement: ReturnType<typeof JSON.parse>, filename: string): void {
  const subjects = statement.subject?.map((subject: { name: string }) => subject.name);
  if (subjects?.length !== 2 || !subjects.includes(filename) || !subjects.includes(`${filename}.spdx.json`)) {
    throw new Error("Expected signed subjects for exactly the native package and its SBOM");
  }
}

function verifyCatalogBuild(root: string, item: NativePackage): NativeBuild {
  const commit = command("git", ["rev-parse", `${item.sourceRelease}^{commit}`], { cwd: root }).trim();
  if (commit !== item.sourceCommit) throw new Error("Release tag differs from reviewed commit");
  const build = loadNativeBuilds(root, commit).find(build => build.suite === item.suite)!;
  if (build.version !== item.version || build.sourceSha256 !== item.sourceSha256
    || buildInputFingerprint(root, build, commit) !== item.reuseInputSha256) {
    throw new Error("Reviewed catalog differs from the tagged native recipe");
  }
  return build;
}

export function downloadNativeAssets(item: NativePackage, directory: string): void {
  verifyCatalogBuild(fileURLToPath(new URL("../../../", import.meta.url)), item);
  fs.mkdirSync(directory, { recursive: true });

  const filename = packageFilename(item);

  command("gh", ["release", "download", item.sourceRelease, "--repo", sourceRepository,
    "--pattern", filename, "--pattern", `${filename}.spdx.json`,
    "--pattern", "provenance.intoto.json", "--pattern", "provenance.sigstore.json", "--dir", directory], {
    env: { ...process.env, GH_TOKEN: process.env.SOURCE_TOKEN ?? process.env.GH_TOKEN },
  });

  verifyNativeAssets(item, directory);
}

export function collectApprovedNative(root: string, destination: string, work: string): void {
  fs.mkdirSync(destination, { recursive: true });

  for (const item of loadNativeManifest(path.join(root, "packaging/apt/native-packages.json")).packages) {
    const directory = path.join(work, item.suite);

    downloadNativeAssets(item, directory);

    for (const filename of [packageFilename(item), `${packageFilename(item)}.spdx.json`]) {
      fs.copyFileSync(path.join(directory, filename), path.join(destination, filename));
    }
  }
}

function verifyPackageMetadata(file: string, build: NativeBuild): void {
  const metadata = command("dpkg-deb", ["--field", file, "Package", "Version", "Architecture"]);

  for (const field of [`Package: ${build.name}`, `Version: ${build.version}`, `Architecture: ${build.architecture}`]) {
    if (!metadata.split(/\r?\n/).includes(field)) throw new Error("Native package metadata differs from its build definition");
  }
}

export function assembleNativeRelease(build: NativeBuild, artifactsRoot: string, destination: string): void {
  const artifacts = fs.readdirSync(artifactsRoot);

  if (artifacts.length !== 1) throw new Error("Expected one native build artifact");

  const directory = path.join(artifactsRoot, artifacts[0]);
  const filename = `${build.name}_${build.version}_arm64.deb`;
  const deb = path.join(directory, filename);
  const digest = sha256(fs.readFileSync(deb));

  if (fs.readFileSync(path.join(directory, "SHA256SUMS"), "utf8").trim() !== `${digest}  ${filename}`) {
    throw new Error("Native build artifact failed its checksum check");
  }

  verifyPackageMetadata(deb, build);

  fs.mkdirSync(destination, { recursive: true });
  fs.copyFileSync(deb, path.join(destination, filename));
  fs.copyFileSync(path.join(directory, `${build.name}.spdx.json`), path.join(destination, `${filename}.spdx.json`));
}

export function reuseExistingNative(root: string, suite: string | undefined, directory: string): boolean {
  const build = loadNativeBuilds(root).find(item => item.suite === suite);

  if (!build) throw new Error("Unknown native release family");

  const tag = `native-${build.suite}-v${build.version}`;
  const approved = loadReviewCatalog(path.join(root, "packaging/apt/native-packages.json")).packages
    .find(item => item.sourceRelease === tag);
  const reused = downloadVerifiedRelease(tag, directory);
  if (approved && !reused) throw new Error("Approved release is missing; do not rebuild its version");

  if (reused) {
    const commit = command("git", ["rev-parse", `native-${build.suite}-v${build.version}^{commit}`], { cwd: root }).trim();
    const releasedBuild = loadNativeBuilds(root, commit).find(item => item.suite === build.suite)!;

    if (buildInputFingerprint(root, build) !== buildInputFingerprint(root, releasedBuild, commit)) {
      throw new Error("Native inputs differ from the existing release; choose a newer Debian version");
    }

    const filename = `${build.name}_${build.version}_arm64.deb`;
    assertNativeSubjects(JSON.parse(fs.readFileSync(path.join(directory, "provenance.intoto.json"), "utf8")), filename);

    verifyPackageMetadata(path.join(directory, filename), build);
    if (approved) verifyNativeAssets(approved, directory);
  }

  return reused;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.cwd();
  const destination = path.resolve(process.env.RELEASE_DESTINATION ?? "out/release");

  switch (process.argv[2]) {
    case "verify-approved":
      for (const item of loadNativeManifest(path.join(root, "packaging/apt/native-packages.json")).packages) {
        const build = verifyCatalogBuild(root, item);
        const directory = path.join(destination, item.suite);
        if (!downloadVerifiedRelease(item.sourceRelease, directory)) throw new Error("Missing approved release");
        verifyNativeAssets(item, directory);
        verifyPackageMetadata(path.join(directory, packageFilename(item)), build);
        console.log(`Verified ${item.sourceRelease} at ${item.sourceCommit}: ${item.sha256}`);
      }
      break;

    case "collect-approved":
      collectApprovedNative(root, destination, path.resolve(process.env.RUNNER_TEMP ?? "out", "approved-native-assets"));
      break;

    case "assemble": {
      const build = loadNativeBuilds(root).find(item => item.suite === process.env.NATIVE_SUITE);

      if (!build) throw new Error("Unknown native release family");

      assembleNativeRelease(build, path.resolve("out/native"), destination);
      break;
    }

    case "check-release":
      console.log(`reused=${reuseExistingNative(root, process.env.NATIVE_SUITE, destination)}`);
      break;

    default:
      throw new Error("Expected verify-approved, collect-approved, assemble or check-release");
  }
}
