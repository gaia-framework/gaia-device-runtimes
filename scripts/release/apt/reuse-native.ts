import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadReviewCatalog, packageFilename, sha256 } from "./model.ts";
import { loadNativeBuilds, validateNativeVersion } from "../native/builds.ts";
import { downloadNativeAssets } from "../native/assets.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const file = path.join(root, "packaging/apt/native-packages.json");
const approval = loadReviewCatalog(file);
const build = loadNativeBuilds(root).find(build => build.name === process.env.NATIVE_PACKAGE);

if (!build) {
  throw new Error("Unknown native package");
}

const item = approval.packages.find(item => item.suite === build.suite);
const unchanged = validateNativeVersion(root, build, item);
const destination = process.env.NATIVE_OUTPUT;

if (!destination) {
  throw new Error("Missing NATIVE_OUTPUT");
}

if (!unchanged || !item) {
  // The build step must produce a new native version; it may not replace the
  // approved release payload under its old Debian version.
  fs.appendFileSync(process.env.GITHUB_OUTPUT!, "reused=false\n");
} else {
  fs.mkdirSync(destination, { recursive: true });

  const filename = packageFilename(item);

  const assets = path.join(process.env.RUNNER_TEMP ?? "out", `native-reuse-${item.suite}`);

  downloadNativeAssets(item, assets);
  fs.copyFileSync(path.join(assets, filename), path.join(destination, filename));

  if (sha256(fs.readFileSync(path.join(destination, filename))) !== item.sha256) {
    throw new Error("Approved native release checksum changed");
  }

  fs.writeFileSync(path.join(destination, "SHA256SUMS"), `${item.sha256}  ${filename}\n`);
  fs.writeFileSync(process.env.GITHUB_OUTPUT!, `reused=true\napproved_version=${item.version}\n`, { flag: "a" });
}
