import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { packageVersions, validateNpmPlan, type NpmReleasePlan } from "./npm-model.ts";

export function prepareNpmRelease(root: string, cli: string): NpmReleasePlan | undefined {
  const changesetDirectory = path.join(root, ".changeset");
  const pending = fs.readdirSync(changesetDirectory).some(name => name.endsWith(".md") && name !== "README.md");
  const preFile = path.join(changesetDirectory, "pre.json");
  const graduating = fs.existsSync(preFile) && JSON.parse(fs.readFileSync(preFile, "utf8")).mode === "exit";

  if (!pending && !graduating) return undefined;

  const before = packageVersions(root);
  const state = path.join(root, "out/release-status.json");

  fs.mkdirSync(path.dirname(state), { recursive: true });
  execFileSync(process.execPath, [cli, "status", "--output", state], { cwd: root, stdio: "inherit" });

  const status = JSON.parse(fs.readFileSync(state, "utf8"));
  const releases: Array<{ name: string; type: string }> = status.releases;

  if (releases.some(item => item.name !== "@gaia-framework/device-runtime-host" && item.type !== "none")
    && !releases.some(item => item.name === "@gaia-framework/device-runtime-host" && item.type !== "none")) {
    const companion = path.join(root, ".changeset/bundled-runtime-host.md");

    if (fs.existsSync(companion)) {
      throw new Error("Reserved host dependency changeset already exists");
    }

    fs.writeFileSync(companion, '---\n"@gaia-framework/device-runtime-host": patch\n---\n\nAdopt the updated bundled device runtime dependencies.\n');
  }

  execFileSync(process.execPath, [cli, "version"], { cwd: root, stdio: "inherit" });

  const after = packageVersions(root);
  const plan: NpmReleasePlan = { schemaVersion: 1, releases: [] };

  for (const [key, version] of after) {
    if (before.get(key) !== version) {
      plan.releases.push({ key, name: `@gaia-framework/${key}`, from: before.get(key)!, version });
    }
  }

  if (plan.releases.length === 0) return undefined;

  validateNpmPlan(root, plan);
  fs.writeFileSync(path.join(root, ".changeset/release-plan.json"), `${JSON.stringify(plan, null, 2)}\n`);

  return plan;
}

export function npmPublishTargets(root: string, required = false) {
  const file = path.join(root, ".changeset/release-plan.json");
  const plan = fs.existsSync(file) ? validateNpmPlan(root, JSON.parse(fs.readFileSync(file, "utf8"))) : undefined;
  if (required && !plan) throw new Error("No reviewed npm release plan");
  const runtimes = plan?.releases.filter(item => item.key !== "device-runtime-host").map(item => item.key) ?? [];

  return { runtimes, host: plan?.releases.some(item => item.key === "device-runtime-host") ?? false };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.cwd();

  if (["outputs", "publish-targets"].includes(process.argv[2])) {
    const targets = npmPublishTargets(root, process.argv[2] === "publish-targets");

    console.log(`runtimes=${JSON.stringify(targets.runtimes)}`);
    console.log(`has_runtimes=${targets.runtimes.length > 0}`);
    console.log(`host=${targets.host}`);
    process.exit(0);
  }

  const cli = fileURLToPath(import.meta.resolve("@changesets/cli/bin.js"));

  prepareNpmRelease(root, cli);

  const yarn = path.join(root, ".yarn/releases/yarn-4.12.0.cjs");

  execFileSync(process.execPath, [yarn, "install", "--mode=skip-build", "--no-immutable"], {
    cwd: root,
    stdio: "inherit",
  });
}
