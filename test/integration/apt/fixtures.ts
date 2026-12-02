import { fileURLToPath } from "node:url";
import { loadNativeBuilds } from "../../../scripts/release/native/builds.ts";
import type { NativePackage } from "../../../scripts/release/apt/model.ts";

// Synthetic records for isolated tests only, never written to the release catalog.
export function testApprovals(): NativePackage[] {
  return loadNativeBuilds(fileURLToPath(new URL("../../../", import.meta.url))).map(build => ({
    ...build, sourceCommit: "1".repeat(40), sha256: "2".repeat(64), reuseInputSha256: "3".repeat(64),
    sourceRelease: `native-${build.suite}-v${build.version}`, sourceWorkflow: "native-release.yml",
    sourceWorkflowRef: "refs/heads/main",
  }));
}
