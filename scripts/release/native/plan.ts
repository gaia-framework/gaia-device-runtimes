import { fileURLToPath } from "node:url";
import path from "node:path";
import { loadReviewCatalog } from "../apt/model.ts";
import { command } from "../apt/repository.ts";
import { loadNativeBuilds, validateNativeVersion } from "./builds.ts";

export function nativeBuildPlan(root: string, requested = "all") {
  if (!["all", "bookworm", "trixie"].includes(requested)) throw new Error("Unknown native suite");

  const builds = loadNativeBuilds(root);
  const approved = loadReviewCatalog(path.join(root, "packaging/apt/native-packages.json"));

  return builds.filter(item => requested === "all" || item.suite === requested).map(build => ({
    ...build,
    lane: `${build.suite}-gstreamer-${build.gstreamer}`,
    output: build.suite === "bookworm" ? "pi-whip-compat" : "pi-whip-trixie",
    artifact: build.suite === "bookworm" ? "gaia-pi-whip-compat-arm64" : "gaia-pi-whip-trixie-arm64",
    unchanged: validateNativeVersion(root, build, approved.packages.find(item => item.suite === build.suite)),
    tag: `native-${build.suite}-v${build.version}`,
  }));
}

export function nativeReleasePlan(root: string, requested: string | undefined, pushed: string | undefined, dryRun: boolean) {
  const suite = pushed?.match(/^native-(bookworm|trixie)-v/)?.[1] ?? requested;

  if (!suite || !["bookworm", "trixie"].includes(suite)) {
    throw new Error("Select Bookworm or Trixie for a native release");
  }

  const [build] = nativeBuildPlan(root, suite);

  if (pushed && pushed !== build.tag) throw new Error("Native tag differs from the build definition");

  if (!dryRun) {
    command("git", ["fetch", "origin", "main"], { cwd: root });
    command("git", ["merge-base", "--is-ancestor", "HEAD", "origin/main"], { cwd: root });
  }

  return { suite: build.suite, version: build.version, tag: build.tag, artifact: build.artifact, unchanged: build.unchanged };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "release") {
    const pushed = process.env.GITHUB_REF_TYPE === "tag" ? process.env.GITHUB_REF_NAME : undefined;
    const release = nativeReleasePlan(process.cwd(), process.env.NATIVE_SUITE, pushed, process.env.RELEASE_DRY_RUN === "true");

    for (const [key, value] of Object.entries(release)) console.log(`${key}=${value}`);
  } else {
    console.log(`matrix=${JSON.stringify({ include: nativeBuildPlan(process.cwd(), process.env.NATIVE_SUITE || "all") })}`);
  }
}
