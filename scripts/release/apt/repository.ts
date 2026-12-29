import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { runTool } from "../run-tool.ts";
import {
  components,
  packageFilename,
  readCatalog,
  sha256,
  suites,
  type Catalog,
  type Component,
  type NativePackage,
} from "./model.ts";

export function command(program: string, args: string[], options: {
  cwd?: string;
  input?: string | Buffer;
  env?: NodeJS.ProcessEnv;
} = {}): string {
  return runTool(program, args, {
    ...options,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
}

function regularFile(file: string): Buffer {
  if (!fs.lstatSync(file).isFile()) {
    throw new Error("Repository input must be a regular file");
  }

  return fs.readFileSync(file);
}

export function addPackage(root: string, item: NativePackage, input: string, component: Component): void {
  if (!components.includes(component)) {
    throw new Error("Unknown apt component");
  }

  const bytes = regularFile(input);
  const metadata = command("dpkg-deb", ["--field", input, "Package", "Version", "Architecture"]);
  const expected = [`Package: ${item.name}`, `Version: ${item.version}`, "Architecture: arm64"];

  if (expected.some(field => !metadata.split(/\r?\n/).includes(field))) {
    throw new Error("Debian package does not match its approved native identity");
  }

  const catalog = readCatalog(root);
  const digest = sha256(bytes);

  if (digest !== item.sha256) {
    throw new Error("Package checksum does not match the reviewed native manifest");
  }

  const existing = catalog.packages.find(entry => entry.name === item.name
    && entry.version === item.version && entry.architecture === item.architecture);

  if (existing && (existing.sha256 !== digest || existing.sourceSha256 !== item.sourceSha256)) {
    throw new Error("An immutable native package version already exists with different bytes");
  }

  if (existing) {
    if (!existing.components.includes(component)) {
      existing.components.push(component);
    }
  } else {
    catalog.packages.push({
      suite: item.suite,
      name: item.name,
      version: item.version,
      architecture: item.architecture,
      filename: `pool/${item.suite}/${item.name}/${packageFilename(item)}`,
      sha256: digest,
      sourceSha256: item.sourceSha256,
      components: [component],
    });
  }

  const entry = catalog.packages.find(candidate => candidate.version === item.version && candidate.name === item.name)!;
  const destination = path.join(root, entry.filename);

  fs.mkdirSync(path.dirname(destination), { recursive: true });

  if (fs.existsSync(destination) && sha256(regularFile(destination)) !== digest) {
    throw new Error("Existing pool file does not match its catalog checksum");
  }

  fs.writeFileSync(destination, bytes);
  fs.writeFileSync(path.join(root, "catalog.json"), `${JSON.stringify(catalog, null, 2)}\n`);
}

function verifyPool(root: string, catalog: Catalog): void {
  for (const item of catalog.packages) {
    if (sha256(regularFile(path.join(root, item.filename))) !== item.sha256) {
      throw new Error("Package pool checksum mismatch");
    }
  }
}

function writeIndex(root: string, catalog: Catalog, suite: string, component: Component): void {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "gaia-apt-index-"));

  try {
    fs.mkdirSync(path.join(temporary, "pool"));

    for (const item of catalog.packages.filter(entry => entry.suite === suite && entry.components.includes(component))) {
      const target = path.join(temporary, item.filename);

      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(root, item.filename), target);
    }

    const index = command("dpkg-scanpackages", ["--multiversion", "pool", "/dev/null"], { cwd: temporary });
    const directory = path.join(root, "dists", suite, component, "binary-arm64");

    fs.mkdirSync(directory, { recursive: true });

    for (const [name, contents] of [["Packages", Buffer.from(index)], ["Packages.gz", gzipSync(index)]] as const) {
      fs.writeFileSync(path.join(directory, name), contents);

      for (const algorithm of ["sha256", "sha512"]) {
        const hashDirectory = path.join(directory, "by-hash", algorithm.toUpperCase());
        const hash = createHash(algorithm).update(contents).digest("hex");

        fs.mkdirSync(hashDirectory, { recursive: true });
        fs.writeFileSync(path.join(hashDirectory, hash), contents);
      }
    }
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

export function publicFingerprint(keyFile: string): string {
  const output = command("gpg", ["--batch", "--with-colons", "--show-keys", keyFile]);
  const primaryKeys = output.split("\n").filter(line => line.startsWith("pub:"));

  if (primaryKeys.length !== 1) {
    throw new Error("Expected exactly one primary public signing key");
  }

  const fingerprint = output.split("\n").find(line => line.startsWith("fpr:"))?.split(":")[9];

  if (!fingerprint || !/^[A-F0-9]{40,64}$/.test(fingerprint)) {
    throw new Error("Invalid public signing key");
  }

  return fingerprint;
}

export function generateRepository(root: string, fingerprint: string, now = new Date()): void {
  if (!/^[A-F0-9]{40,64}$/.test(fingerprint)) {
    throw new Error("An exact signing fingerprint is required");
  }

  const key = path.join(root, "gaia-archive-keyring.gpg");
  const publicKey = runTool("gpg", ["--batch", "--export-options", "export-minimal", "--export", fingerprint]);

  if (publicKey.length === 0) {
    throw new Error("Signing public key is unavailable");
  }

  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(key, publicKey);

  if (publicFingerprint(key) !== fingerprint) {
    throw new Error("Exported public key fingerprint mismatch");
  }

  const catalog = readCatalog(root);

  verifyPool(root, catalog);

  const validUntil = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  for (const suite of suites) {
    for (const component of components) {
      writeIndex(root, catalog, suite, component);
    }

    const directory = path.join(root, "dists", suite);

    for (const name of ["Release", "InRelease", "Release.gpg"]) {
      fs.rmSync(path.join(directory, name), { force: true });
    }

    const hashes = command("apt-ftparchive", ["release", `dists/${suite}`], { cwd: root })
      .replace(/^Date:.*\n/m, "");
    const headers = [
      "Origin: GAIA",
      "Label: GAIA Native Packages",
      `Suite: ${suite}`,
      `Codename: ${suite}`,
      "Architectures: arm64",
      "Components: main testing",
      "Acquire-By-Hash: yes",
      `Date: ${now.toUTCString()}`,
      `Valid-Until: ${validUntil.toUTCString()}`,
    ];

    fs.writeFileSync(path.join(directory, "Release"), `${headers.join("\n")}\n${hashes}`);

    const passphrase = process.env.APT_SIGNING_PASSPHRASE ?? "";
    const signingArgs = ["--batch", "--yes", "--pinentry-mode", "loopback", "--passphrase-fd", "0",
      "--local-user", fingerprint, "--digest-algo", "SHA256"];

    command("gpg", [...signingArgs, "--output", path.join(directory, "InRelease"),
      "--clearsign", path.join(directory, "Release")], { input: `${passphrase}\n` });

    command("gpg", [...signingArgs, "--output", path.join(directory, "Release.gpg"),
      "--detach-sign", path.join(directory, "Release")], { input: `${passphrase}\n` });

    command("gpgv", ["--keyring", key, path.join(directory, "InRelease")]);
  }

  fs.writeFileSync(path.join(root, "fingerprint.txt"), `${fingerprint}\n`);
}

const allowedRootFiles = new Set(["catalog.json", "gaia-archive-keyring.gpg", "fingerprint.txt", "index.html", "install.sh"]);

function isRepositoryMetadata(relative: string): boolean {
  const match = /^dists\/(bookworm|trixie)\/(.+)$/.exec(relative);
  if (!match) return false;
  const metadata = match[2];
  if (["Release", "InRelease", "Release.gpg"].includes(metadata)) return true;

  return /^(main|testing)\/binary-arm64\/(Packages(\.gz)?|by-hash\/(SHA256\/[a-f0-9]{64}|SHA512\/[a-f0-9]{128}))$/.test(metadata);
}

function verifyPublicFile(file: string, relative: string): void {
  if (relative.includes("/by-hash/")) {
    const algorithm = path.basename(path.dirname(file)).toLowerCase();

    if (createHash(algorithm).update(fs.readFileSync(file)).digest("hex") !== path.basename(file)) {
      throw new Error("Retained index hash mismatch");
    }
  }

  if (!file.endsWith(".deb") && !file.endsWith(".crate") && !file.endsWith(".gz") && !file.endsWith(".gpg")) {
    const content = fs.readFileSync(file, "utf8");

    if (/BEGIN (?:PGP PRIVATE KEY BLOCK|OPENSSH PRIVATE KEY|RSA PRIVATE KEY)|github_pat_|gh[pousr]_\w{20,}/.test(content)) {
      throw new Error("Potential credential material in public output");
    }
  }
}

export function auditSite(root: string): void {
  const catalog = readCatalog(root);
  const poolPaths = new Set(catalog.packages.map(item => item.filename));
  const sourcePaths = new Set(catalog.packages.flatMap(item => ["upstream.crate", "Dockerfile", "validate-installed.sh", "build.sh",
    ...(item.suite === "bookworm" ? ["Cargo.lock"] : [])]
    .map(name => `sources/${item.suite}/${item.version}/${item.sourceSha256}/${name}`)));
  const sbomPaths = new Set(catalog.packages.map(item => `sbom/${packageFilename(item)}.spdx.json`));

  function inspect(directory: string): void {
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, item.name);
      const relative = path.relative(root, file).split(path.sep).join("/");

      if (item.isSymbolicLink() || (!item.isFile() && !item.isDirectory())) {
        throw new Error("Public site may contain only regular files and directories");
      }

      if (relative.split("/").some(part => part.startsWith(".") || /secret|private[-_]?key|credentials|\.env/i.test(part))) {
        throw new Error("Unexpected sensitive-looking public path");
      }

      if (!relative.includes("/") && !allowedRootFiles.has(relative)
        && !["pool", "dists", "sources", "sbom"].includes(relative)) {
        throw new Error("Unexpected public site content");
      }

      if (item.isDirectory()) {
        inspect(file);

        continue;
      }

      if (!allowedRootFiles.has(relative) && !poolPaths.has(relative)
        && !isRepositoryMetadata(relative) && !sourcePaths.has(relative) && !sbomPaths.has(relative)) {
        throw new Error("File is not in the public output allowlist");
      }

      verifyPublicFile(file, relative);
    }
  }

  inspect(root);
  verifyPool(root, catalog);
}
