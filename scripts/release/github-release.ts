import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { command } from "./apt/repository.ts";
import { sha256, sourceRepository } from "./apt/model.ts";

export function verifyReleaseOrigin(statement: ReturnType<typeof JSON.parse>, tag: string, commit: string): string {
  const workflow = tag.startsWith("native-") ? "native-release.yml" : "release.yml";
  const prefix = `https://github.com/${sourceRepository}/.github/workflows/${workflow}@`;
  const identity = statement.predicate?.runDetails?.builder?.id;
  const refs = ["refs/heads/main", `refs/tags/${tag}`];
  if (workflow === "release.yml") refs.push(commit);

  if (!/^[0-9a-f]{40}$/.test(commit) || !refs.some(ref => identity === prefix + ref)) {
    throw new Error("Existing release has an unexpected signing workflow");
  }
  const dependencies = statement.predicate?.buildDefinition?.resolvedDependencies;
  if (statement._type !== "https://in-toto.io/Statement/v1" || statement.predicateType !== "https://slsa.dev/provenance/v1"
    || !Array.isArray(dependencies) || dependencies.length !== 1
    || dependencies[0]?.uri !== `git+https://github.com/${sourceRepository}@${commit}`
    || dependencies[0]?.digest?.gitCommit !== commit) {
    throw new Error("Release provenance does not match the source repository and immutable commit");
  }
  return identity;
}

export function verifyReleasePayloads(directory: string, expected: Map<string, string>): void {
  const statement = JSON.parse(fs.readFileSync(path.join(directory, "provenance.intoto.json"), "utf8"));
  const subjects: Array<{ name: string; digest?: { sha256?: string } }> = statement.subject;

  if (!Array.isArray(subjects) || subjects.length === 0 || new Set(subjects.map(item => item.name)).size !== subjects.length) {
    throw new Error("Invalid release provenance subjects");
  }

  for (const subject of subjects) {
    if (!/^[a-zA-Z0-9._+~-]+$/.test(subject.name) || subject.name === "." || subject.name === "..") {
      throw new Error("Unsafe release asset name");
    }

    const file = path.join(directory, subject.name);

    if (!fs.lstatSync(file).isFile() || sha256(fs.readFileSync(file)) !== subject.digest?.sha256) {
      throw new Error("Existing release asset differs from its signed provenance");
    }
  }

  for (const [name, digest] of expected) {
    if (!subjects.some(subject => subject.name === name && subject.digest?.sha256 === digest)) {
      throw new Error("Existing release contains different immutable payloads");
    }
  }

  if (subjects.filter(subject => /\.(deb|tgz)$/.test(subject.name)).length !== expected.size) {
    throw new Error("Existing release has a different payload set");
  }

  const checksums = fs.readFileSync(path.join(directory, "SHA256SUMS"), "utf8").trim().split(/\r?\n/);

  if (checksums.length !== subjects.length || new Set(checksums).size !== checksums.length
    || checksums.some(line => !subjects.some(subject => line === `${subject.digest?.sha256}  ${subject.name}`))) {
    throw new Error("Existing release checksums differ from signed subjects");
  }

  const allowed = new Set([...subjects.map(subject => subject.name), "SHA256SUMS", "provenance.intoto.json", "provenance.sigstore.json"]);

  if (fs.readdirSync(directory).some(name => !allowed.has(name))) {
    throw new Error("Existing release contains unattested extra assets");
  }
}

export function downloadVerifiedRelease(tag: string, previous: string): boolean {
  if (process.env.GH_REPO !== sourceRepository) throw new Error("Unexpected release repository");
  let release: { draft: boolean; prerelease: boolean; assets: Array<{ name: string }> };

  try {
    release = JSON.parse(command("gh", ["api", `repos/${process.env.GH_REPO}/releases/tags/${tag}`]));
  } catch (error) {
    const detail = (error as { stderr?: string | Buffer }).stderr?.toString() ?? "";

    if (/HTTP 404/.test(detail)) return false;

    throw error;
  }

  if (release.draft) throw new Error("An incomplete draft release requires maintainer recovery before retrying");
  if (tag.startsWith("native-") && release.prerelease) throw new Error("A native release must be stable");

  if (release.assets.some(asset => !/^[a-zA-Z0-9._+~-]+$/.test(asset.name) || [".", ".."].includes(asset.name))) {
    throw new Error("Unsafe existing release asset name");
  }

  fs.mkdirSync(previous, { recursive: true });
  command("gh", ["release", "download", tag, "--repo", process.env.GH_REPO!, "--dir", previous]);

  const statementFile = path.join(previous, "provenance.intoto.json");
  const statement = JSON.parse(fs.readFileSync(statementFile, "utf8"));
  const taggedCommit = command("git", ["rev-parse", `${tag}^{commit}`]).trim();
  const identity = verifyReleaseOrigin(statement, tag, taggedCommit);

  command("cosign", ["verify-blob", "--bundle", path.join(previous, "provenance.sigstore.json"),
    "--certificate-identity", identity, "--certificate-oidc-issuer", "https://token.actions.githubusercontent.com", statementFile]);

  const payloads = new Map(fs.readdirSync(previous).filter(name => /\.(deb|tgz)$/.test(name))
    .map(name => [name, sha256(fs.readFileSync(path.join(previous, name)))]));

  if (payloads.size === 0) throw new Error("Existing release has no package payloads");

  verifyReleasePayloads(previous, payloads);

  return true;
}

export function reuseGitHubRelease(tag: string, directory: string): boolean {
  const expected = new Map(fs.readdirSync(directory).filter(name => /\.(deb|tgz)$/.test(name))
    .map(name => [name, sha256(fs.readFileSync(path.join(directory, name)))]));

  if (expected.size === 0) throw new Error("No release payloads were prepared");

  const previous = path.resolve(process.env.RUNNER_TEMP ?? "out", "existing-release");

  if (!downloadVerifiedRelease(tag, previous)) return false;

  verifyReleasePayloads(previous, expected);
  fs.cpSync(previous, directory, { recursive: true });

  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const tag = process.env.RELEASE_TAG;

  if (!tag || !/^(?:native-(?:bookworm|trixie)|raspberry-pi-runtime|arduino-serial-runtime|device-runtime-host)-v[0-9][a-zA-Z0-9.+~-]*$/.test(tag)) {
    throw new Error("Invalid release tag");
  }

  if (process.argv[2] === "check") {
    console.log(`reused=${reuseGitHubRelease(tag, path.resolve("out/release"))}`);
  } else if (process.argv[2] === "publish") {
    if (process.env.GH_REPO !== sourceRepository || process.env.GITHUB_REPOSITORY !== sourceRepository) {
      throw new Error("Unexpected release repository");
    }
    const refs = command("git", ["ls-remote", "origin", `refs/tags/${tag}`, `refs/tags/${tag}^{}`])
      .trim().split(/\r?\n/).filter(Boolean);
    const existingCommit = refs.find(line => line.endsWith("^{}")) ?? refs[0];

    if (existingCommit && existingCommit.split(/\s/)[0] !== process.env.GITHUB_SHA) {
      throw new Error("The release tag already points at another commit");
    }

    // The workflow-wide lock and preflight prevent replacing an existing release.
    command("gh", ["release", "create", tag, "--target", process.env.GITHUB_SHA!, "--title", tag,
      "--latest=false", "--generate-notes", ...(process.env.RELEASE_PRERELEASE === "true" ? ["--prerelease"] : []),
      ...fs.readdirSync("out/release").map(name => path.join("out/release", name))]);
  } else {
    throw new Error("Expected check or publish");
  }
}
