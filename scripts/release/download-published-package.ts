import { requireSamePackageContent } from "./archive-content.ts";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fetchAfterPublish, publicPackage } from "./publishedPackage.ts";

const workspace = process.env.RELEASE_WORKSPACE?.trim();
const manifestPath = process.env.RELEASE_MANIFEST?.trim();
const destination = process.env.RELEASE_DESTINATION?.trim();

if (!workspace || !manifestPath || !destination) {
  throw new Error(
    "RELEASE_WORKSPACE, RELEASE_MANIFEST and RELEASE_DESTINATION are required",
  );
}

const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
const specification = `${workspace}@${manifest.version}`;
const request = process.env.WAIT_FOR_NPM_PUBLICATION === "true" ? fetchAfterPublish : fetch;
const metadata = await publicPackage(workspace, manifest.version, request);
if (!metadata) throw new Error(`Missing public registry version: ${specification}`);

const tarball = new URL(metadata.dist?.tarball ?? "");
const expectedIntegrity = metadata.dist?.integrity;
if (
  tarball.protocol !== "https:" ||
  tarball.origin !== "https://registry.npmjs.org" || tarball.username || tarball.password ||
  typeof expectedIntegrity !== "string"
) {
  throw new Error(`${specification} returned invalid registry distribution metadata`);
}

const response = await request(tarball, {
  redirect: "error",
});
if (!response.ok) {
  throw new Error(`Unable to download ${specification}: HTTP ${response.status}`);
}

const archive = Buffer.from(await response.arrayBuffer());
const actualIntegrity = `sha512-${crypto.createHash("sha512").update(archive).digest("base64")}`;
if (actualIntegrity !== expectedIntegrity) {
  throw new Error(`${specification} registry tarball failed its SHA-512 integrity check`);
}

await fs.mkdir(path.dirname(destination), { recursive: true });
await fs.writeFile(destination, archive, { mode: 0o600 });
requireSamePackageContent(path.resolve("out/npm-candidate.tgz"), destination);
console.log(`Downloaded verified registry archive for ${specification}`);
