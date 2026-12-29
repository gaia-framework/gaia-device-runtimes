import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadManifest, loadNativeManifest, packageFilename, readCatalog, sha256, suites, type Component } from "./model.ts";
import { addPackage, auditSite, command, generateRepository, publicFingerprint } from "./repository.ts";
import { downloadNativeAssets } from "../native/assets.ts";

const repository = fileURLToPath(new URL("../../../", import.meta.url));

function required(name: string): string {
  const value = process.env[name];

  if (!value) {
    throw new Error(`Missing ${name}`);
  }

  return value;
}

export function extractSnapshot(archive: string, destination: string): void {
  const names = command("tar", ["-tzf", archive]).trim().split("\n");
  const entries = command("tar", ["-tvzf", archive]).trim().split("\n");

  if (names.length !== entries.length || entries.some(line => !/^[d-]/.test(line))
    || names.some(name => !/^[a-zA-Z0-9_./+~:-]+$/.test(name) || name.startsWith("/")
      || name.split("/").includes(".."))) {
    throw new Error("Unsafe snapshot archive");
  }

  fs.mkdirSync(destination, { recursive: true });

  if (fs.readdirSync(destination).length !== 0) {
    throw new Error("Snapshot destination must be empty");
  }

  command("tar", ["-xzf", archive, "--no-same-owner", "--no-same-permissions", "-C", destination]);

  auditSite(destination);
}

function verifySnapshot(directory: string, fingerprint: string): string {
  const archive = path.join(directory, "site.tar.gz");
  const key = path.join(directory, "gaia-archive-keyring.gpg");

  if (publicFingerprint(key) !== fingerprint) {
    throw new Error("Snapshot signing key mismatch");
  }

  command("gpgv", ["--keyring", key, `${archive}.sig`, archive]);

  return archive;
}

function downloadPrevious(root: string, work: string, fingerprint: string, restoreTag?: string): void {
  const target = restoreTag || command("gh", ["api",
    `repos/${required("APT_REPOSITORY")}/releases/latest`, "--jq", ".tag_name"]).trim();

  if (!/^apt-[a-zA-Z0-9.-]+$/.test(target)) {
    throw new Error("Invalid snapshot tag");
  }

  const previous = path.join(work, restoreTag ? "restore-assets" : "previous");

  fs.mkdirSync(previous, { recursive: true });

  command("gh", ["release", "download", target, "--repo", required("APT_REPOSITORY"),
    "--pattern", "site.tar.gz*", "--pattern", "gaia-archive-keyring.gpg", "--dir", previous]);

  extractSnapshot(verifySnapshot(previous, fingerprint), root);
  const catalog = readCatalog(root);
  if (!suites.every(suite => catalog.packages.some(item => item.suite === suite && item.components.includes("main")))) {
    throw new Error("Existing archive snapshot must retain main packages for both suites");
  }
}

function importRelease(root: string, work: string, component: Component): void {
  const manifest = loadNativeManifest(path.join(repository, "packaging/apt/native-packages.json"));
  for (const item of manifest.packages) {
    const assets = path.join(work, "assets", item.suite);
    const filename = packageFilename(item);

    downloadNativeAssets(item, assets);
    addPackage(root, item, path.join(assets, filename), component);

    const sbom = `${filename}.spdx.json`;
    const bytes = fs.readFileSync(path.join(assets, sbom));

    fs.mkdirSync(path.join(root, "sbom"), { recursive: true });
    fs.writeFileSync(path.join(root, "sbom", sbom), bytes);

    const source = path.join(root, "sources", item.suite, item.version, item.sourceSha256);

    fs.mkdirSync(source, { recursive: true });

    command("curl", ["--fail", "--location", "--proto", "=https", "--tlsv1.2", item.sourceUrl,
      "--output", path.join(source, "upstream.crate")]);

    if (sha256(fs.readFileSync(path.join(source, "upstream.crate"))) !== item.sourceSha256) {
      throw new Error("Upstream source checksum mismatch");
    }

    const buildInputs = ["Dockerfile", "validate-installed.sh", ...(item.suite === "bookworm" ? ["Cargo.lock"] : [])];

    for (const name of buildInputs) {
      const content = command("git", ["show", `${item.sourceCommit}:${item.context}/${name}`], { cwd: repository });

      fs.writeFileSync(path.join(source, name), content);
    }
  }
}

// The selected snapshot owns main. Keep artifacts used by clients of the
// superseded snapshot, but do not silently promote those versions again.
export function retainSupersededSnapshot(selectedRoot: string, latestRoot: string): void {
  const selected = readCatalog(selectedRoot);
  const latest = readCatalog(latestRoot);
  for (const item of latest.packages) {
    const retained = selected.packages.find(entry => entry.filename === item.filename);
    if (!retained) {
      selected.packages.push({ ...item, components: ["testing"] });
    } else if (retained.sha256 !== item.sha256 || retained.sourceSha256 !== item.sourceSha256) {
      throw new Error("Restored package identity collision");
    }
  }
  fs.cpSync(latestRoot, selectedRoot, { recursive: true, force: false, errorOnExist: false });
  fs.writeFileSync(path.join(selectedRoot, "catalog.json"), `${JSON.stringify(selected, null, 2)}\n`);
}

export function publish(): void {
  const root = path.resolve(required("APT_SITE"));
  const work = path.resolve(required("APT_WORK"));
  const fingerprint = required("APT_SIGNING_FINGERPRINT");
  const operation = required("APT_OPERATION");

  if (!["publish-testing", "promote", "refresh", "restore"].includes(operation)) {
    throw new Error("Unknown operation");
  }

  if (process.env.APT_BOOTSTRAP === "true") {
    throw new Error("Existing GAIA archive requires a verified previous snapshot; never bootstrap an empty site");
  }
  if (required("APT_REPOSITORY") !== "gaia-framework/gaia-apt"
    || fingerprint !== "E21F88CABC881AEFA003D7CCA417F02C189C4BE2") {
    throw new Error("Unexpected GAIA archive repository or key fingerprint");
  }

  fs.mkdirSync(work, { recursive: true });

  downloadPrevious(root, work, fingerprint);

  if (operation === "publish-testing") {
    importRelease(root, work, "testing");
  }

  if (operation === "promote") {
    const catalog = readCatalog(root);

    for (const item of loadManifest(path.join(repository, "packaging/apt/native-packages.json"))) {
      const existing = catalog.packages.find(entry => entry.name === item.name && entry.version === item.version);

      if (!existing || !existing.components.includes("testing") || existing.sha256 !== item.sha256) {
        throw new Error("Promotions require the exact approved package in testing first");
      }

      addPackage(root, item, path.join(root, existing.filename), "main");
    }
  }

  if (operation === "restore") {
    // Recover an older catalog while retaining immutable files and by-hash indexes
    // from the latest deployment, so clients using its metadata can still finish.
    const old = path.join(work, "restored");
    fs.renameSync(root, old);
    downloadPrevious(root, work, fingerprint, required("APT_RESTORE_SNAPSHOT"));
    retainSupersededSnapshot(root, old);
  }

  generateRepository(root, fingerprint);

  fs.copyFileSync(path.join(repository, "packaging/raspberry-pi/configure-apt.sh"), path.join(root, "install.sh"));

  const installHash = sha256(fs.readFileSync(path.join(root, "install.sh")));
  const sourceLinks = readCatalog(root).packages.map(item => {
    const source = `sources/${item.suite}/${item.version}/${item.sourceSha256}`;
    const revision = item.version.slice(item.version.lastIndexOf("-") + 1);
    const upstream = item.version.slice(0, item.version.lastIndexOf("-"));

    fs.writeFileSync(path.join(root, source, "build.sh"), String.raw`#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"
docker build --platform linux/arm64 --target artifact \
  --build-arg PLUGIN_VERSION='${upstream}' --build-arg PACKAGE_REVISION='${revision}' \
  --build-arg PLUGIN_SHA256='${item.sourceSha256}' --output type=local,dest=out .
`);

    return `<li>
  ${item.name} ${item.version}:
  <a href="${source}/upstream.crate">upstream source</a>,
  <a href="${source}/Dockerfile">build recipe</a>,
  <a href="${source}/build.sh">build command</a>,
  ${item.suite === "bookworm" ? `<a href="${source}/Cargo.lock">dependency lockfile</a>,` : ""}
  <a href="${source}/validate-installed.sh">plugin validation</a>,
  <a href="sbom/${packageFilename(item)}.spdx.json">SPDX</a>
</li>`;
  }).join("\n");

  fs.writeFileSync(path.join(root, "index.html"), `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>GAIA native apt repository</title>
<style>
  body {
    font: 1rem/1.6 system-ui, sans-serif;
    max-width: 58rem;
    margin: 3rem auto;
    padding: 0 1rem;
  }

  pre {
    overflow: auto;
    padding: 1rem;
    background: #f2f4f6;
  }

  td, th {
    text-align: left;
    padding: .4rem 1rem .4rem 0;
  }

  code {
    overflow-wrap: anywhere;
  }
</style>
<h1>GAIA native apt repository</h1>
<p>
  ARM64 GStreamer WHIP plugins for Raspberry Pi OS and Debian. The GAIA host and SDKs are installed
  separately through npm/Yarn. Apt access requires no GitHub or npm credentials.
</p>
<table>
  <tr><th>OS</th><th>GStreamer</th><th>Package / plugin</th></tr>
  <tr><td>Bookworm</td><td>1.22.x</td><td>gaia-gstreamer-webrtchttp-compat / whipsink</td></tr>
  <tr><td>Trixie</td><td>1.26.x</td><td>gaia-gstreamer-rswebrtc / whipclientsink</td></tr>
</table>
<h2>Configure once</h2>
<p>
  Use a 64-bit ARM system and its matching OS suite. Read the setup script before running it. Choose
  <code>main</code> for qualified packages or <code>testing</code> to opt into release
  qualification. A new archive may initially contain packages only in testing.
</p>
<pre>sudo apt update
sudo apt install ca-certificates curl gnupg gstreamer1.0-tools
curl --fail --location --proto '=https' --tlsv1.2 https://gaia-framework.github.io/gaia-apt/install.sh --output gaia-apt-setup.sh
less gaia-apt-setup.sh
sudo bash gaia-apt-setup.sh main
sudo apt update</pre>
<p>
  Setup script SHA256: <code>${installHash}</code>. Archive key fingerprint:
  <code>${fingerprint}</code>. The script pins the archive key and uses a dedicated Deb822 source
  with <code>Signed-By</code>; it does not enroll a device or change GAIA credentials.
</p>
<h2>Install the matching package</h2>
<pre># Trixie:
sudo apt install gaia-gstreamer-rswebrtc
gst-inspect-1.0 whipclientsink

# Bookworm, instead:
sudo apt install gaia-gstreamer-webrtchttp-compat
gst-inspect-1.0 whipsink</pre>
<h2>Upgrades and rollback</h2>
<p>
  Inspect versions with <code>apt-cache policy</code>. Upgrade with <code>sudo apt install
  --only-upgrade</code> followed by the package name. Restart the process hosting your camera
  publisher so it loads the new plugin. Enrollment and runtime credentials remain unchanged.
</p>
<p>
  Use <code>sudo apt-mark hold</code> followed by the package name to keep a qualified version, and
  <code>unhold</code> to resume upgrades. To downgrade, select a retained version from
  <code>apt-cache policy</code> and run <code>sudo apt install --allow-downgrades
  package=version</code>. Never mix Bookworm and Trixie sources, or disable signature/date checks to
  work around errors.
</p>
<h2>Verification and source</h2>
<p>
  <a href="gaia-archive-keyring.gpg">Public archive key</a> · <a
  href="fingerprint.txt">Fingerprint</a> · <a href="catalog.json">Version/checksum catalog</a>
</p>
<p>
  Matching source and build information is retained for every indexed package version. Package
  versions and pool URLs are immutable.
</p>
<ul>${sourceLinks}</ul>
</html>\n`);

  auditSite(root);

  const archive = path.join(work, "site.tar.gz");

  command("tar", ["-czf", archive, "-C", root, "."]);

  command("gpg", ["--batch", "--yes", "--pinentry-mode", "loopback", "--passphrase-fd", "0",
    "--local-user", fingerprint, "--output", `${archive}.sig`, "--detach-sign", archive],
    { input: `${process.env.APT_SIGNING_PASSPHRASE ?? ""}\n` });

  fs.copyFileSync(path.join(root, "gaia-archive-keyring.gpg"), path.join(work, "gaia-archive-keyring.gpg"));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  publish();
}
