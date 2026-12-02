import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import { npmPackages } from "../../scripts/release/npm-packages.ts";
import { componentNotes } from "../../scripts/release/platform.ts";

it("binds all five component versions to their published bytes", async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "runtime-release-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = "a".repeat(40);
  const hash = "b".repeat(64);
  const bytes = Buffer.from("package fixture");
  const digest = "sha256:" + createHash("sha256").update(bytes).digest("hex");
  const integrity = "sha512-" + createHash("sha512").update(bytes).digest("base64");
  function save(file: string, data: unknown) {
    const dest = path.join(root, file);
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, JSON.stringify(data));
  }
  for (const [key, pkg] of Object.entries(npmPackages)) {
    save(pkg.manifest, { name: `@gaia-framework/${key}`, version: "1.0.0" });
  }
  const packages = [
    { suite: "bookworm", name: "gaia-gstreamer-webrtchttp-compat", version: "0.11.4-4", gstreamer: "1.22", element: "whipsink", crate: "gst-plugin-webrtchttp" },
    { suite: "trixie", name: "gaia-gstreamer-rswebrtc", version: "0.15.3-2", gstreamer: "1.26", element: "whipclientsink", crate: "gst-plugin-webrtc" },
  ].map(({ crate, ...item }) => ({
    ...item, architecture: "arm64", sha256: hash, context: "packaging/raspberry-pi/" + item.suite,
    sourceUrl: `https://static.crates.io/crates/${crate}/${crate}-${item.version.split("-")[0]}.crate`,
    sourceSha256: hash, reuseInputSha256: hash, sourceCommit: source, sourceWorkflow: "native-release.yml",
    sourceWorkflowRef: "refs/heads/main", sourceRelease: `native-${item.suite}-v${item.version}`,
  }));
  const catalog = "packaging/apt/native-packages.json";
  save(catalog, { schemaVersion: 2, packages });
  let tarballIntegrity = integrity;
  const get = async (url: string) => {
    if (url.endsWith(".tgz")) return new Response(bytes);
    const name = decodeURIComponent(new URL(url).pathname.split("/")[1]);
    return Response.json({ name, version: "1.0.0", gitHead: source, dist: {
      tarball: "https://registry.npmjs.org/test.tgz", integrity: tarballIntegrity,
    } });
  };
  const asset = (tag: string, filename: string, sha: string) => {
    assert.equal(sha, source);
    assert.ok(tag.includes("-v"));
    return filename.endsWith(".deb") ? "sha256:" + hash : digest;
  };
  const render = () => componentNotes(root, asset, get);
  const rows = await render();
  for (const key of Object.keys(npmPackages)) assert.ok(rows.includes(`${key}-v1.0.0`));
  for (const item of packages) assert.ok(rows.includes(item.sourceRelease));
  await assert.rejects(() => componentNotes(root, () => "sha256:wrong", get), /differs/);
  tarballIntegrity = "sha512:wrong";
  await assert.rejects(render, /differs/);
  tarballIntegrity = integrity;
  save(catalog, { schemaVersion: 2, packages: packages.slice(1) });
  await assert.rejects(render, /two supported|Both native suites/);
  save(npmPackages["device-runtime-host"].manifest, { name: "@gaia-framework/device-runtime-host", version: "1.0.0-rc.1" });
  await assert.rejects(render, /stable package version/);
});
