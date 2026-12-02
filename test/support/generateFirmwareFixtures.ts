import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { initEmbeddedProject } from "@gaia-framework/device-runtime-cli";

export const firmwareProjects = [
  { name: "workbench-uno", target: "uno-r4-wifi", configuration: true, sdk: true, customSketch: true },
  { name: "workbench-uno-serial", target: "uno-r4-serial", configuration: false, sdk: false, customSketch: false },
  { name: "event-queue-recovery", target: "uno-r4-wifi", configuration: false, sdk: true, customSketch: true },
] as const;

export const firmwareFixtureRoot = fileURLToPath(new URL("../acceptance/firmware/", import.meta.url));
const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const cliEntry = fileURLToPath(import.meta.resolve("@gaia-framework/device-runtime-cli"));
export const firmwareSdkRoot = path.join(path.dirname(cliEntry), "firmware-kit-src");

export async function generateFirmwareFixtures(outputRoot: string): Promise<string> {
  const repository = JSON.parse(await readFile(path.join(repositoryRoot, "package.json"), "utf8")) as {
    devDependencies: Record<string, string>;
  };
  const installed = JSON.parse(await readFile(path.resolve(path.dirname(cliEntry), "../package.json"), "utf8")) as {
    version: string;
  };
  const pinnedVersion = repository.devDependencies["@gaia-framework/device-runtime-cli"];

  if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(pinnedVersion) || installed.version !== pinnedVersion) {
    throw new Error("Firmware generation requires the exact CLI version pinned in package.json; run yarn install --immutable.");
  }

  const root = path.resolve(outputRoot);
  await mkdir(root, { recursive: true });

  for (const project of firmwareProjects) {
    const destination = path.join(root, project.name);
    if (path.dirname(destination) !== root) throw new Error("Firmware project must stay inside its output directory.");

    // This is disposable build output. Start fresh so removed SDK files cannot survive an upgrade.
    await rm(destination, { recursive: true, force: true });
    await initEmbeddedProject({ target: project.target, name: project.name, out: destination });

    if (project.customSketch) {
      await copyFile(
        path.join(firmwareFixtureRoot, project.name, `${project.name}.ino`),
        path.join(destination, `${project.name}.ino`),
      );
    }

    if (project.configuration) {
      const placeholder = path.join(firmwareFixtureRoot, project.name, "gaia_config.example.h");
      await copyFile(placeholder, path.join(destination, "gaia_config.example.h"));
      await copyFile(placeholder, path.join(destination, "gaia_config.h"));
    }
  }

  await writeFile(path.join(root, "firmware-build.json"), JSON.stringify({
    frameworkCli: `@gaia-framework/device-runtime-cli@${pinnedVersion}`,
    projects: firmwareProjects.map(project => project.name),
  }, null, 2) + "\n");

  return pinnedVersion;
}
