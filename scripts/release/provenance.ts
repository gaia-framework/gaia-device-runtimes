import fs from "node:fs";
import path from "node:path";
import { sha256 } from "./apt/model.ts";
import { fileURLToPath } from "node:url";

export function releaseSigningIdentity(repository: string, claims: { job_workflow_ref?: unknown }): string {
  const workflow = claims.job_workflow_ref;
  const prefix = `${repository}/.github/workflows/`;

  if (typeof workflow !== "string" || !workflow.startsWith(prefix)
    || !/^(release|native-release)\.yml@(?:refs\/(?:heads|tags)\/[a-zA-Z0-9._/+~-]+|[a-f0-9]{40})$/.test(workflow.slice(prefix.length))) {
    throw new Error("Unexpected release signing job identity");
  }

  return `https://github.com/${workflow}`;
}

async function currentSigningIdentity(): Promise<string> {
  // Fulcio uses job_workflow_ref, including when release.yml is called by another workflow.
  const request = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const authorization = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;

  if (!request || !authorization) throw new Error("GitHub Actions OIDC access is required");

  const url = new URL(request);

  url.searchParams.set("audience", "sigstore");

  const response = await fetch(url, { headers: { authorization: `Bearer ${authorization}` } });

  if (!response.ok) throw new Error(`OIDC identity request failed: ${response.status}`);

  const { value } = await response.json() as { value: string };
  const claims = JSON.parse(Buffer.from(value.split(".")[1], "base64url").toString("utf8"));

  // Only the public identity is emitted; the short-lived token stays in this process.
  return releaseSigningIdentity(process.env.GITHUB_REPOSITORY!, claims);
}

function writeProvenance(): void {
  const directory = path.resolve("out/release");
  const identity = process.env.WORKFLOW_IDENTITY;
  const commit = process.env.GITHUB_SHA;

  if (!identity?.startsWith("https://github.com/") || !commit || !/^[a-f0-9]{40}$/.test(commit)) {
    throw new Error("A workflow identity and exact source commit are required");
  }

  const names = fs.readdirSync(directory).filter(name => name !== "SHA256SUMS" && !name.startsWith("provenance.")).sort();

  if (names.length === 0 || names.some(name => !/^[a-zA-Z0-9._+~-]+$/.test(name)
    || !fs.lstatSync(path.join(directory, name)).isFile())) {
    throw new Error("Release output must contain only named regular files");
  }

  const subject = names.map(name => ({ name, digest: { sha256: sha256(fs.readFileSync(path.join(directory, name))) } }));

  const lines = subject.map(item => `${item.digest.sha256}  ${item.name}`);
  fs.writeFileSync(path.join(directory, "SHA256SUMS"), `${lines.join("\n")}\n`);
  fs.writeFileSync(path.join(directory, "provenance.intoto.json"), `${JSON.stringify({
    _type: "https://in-toto.io/Statement/v1",
    subject,
    predicateType: "https://slsa.dev/provenance/v1",
    predicate: {
      buildDefinition: {
        buildType: "https://actions.github.io/buildtypes/workflow/v1",
        resolvedDependencies: [{ uri: `git+https://github.com/${process.env.GITHUB_REPOSITORY}@${commit}`, digest: { gitCommit: commit } }],
      },
      runDetails: {
        builder: { id: identity },
        metadata: { invocationId: `https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` },
      },
    },
  }, null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "identity") {
    console.log(await currentSigningIdentity());
  } else if (process.argv[2] === "write") {
    writeProvenance();
  } else {
    throw new Error("Expected identity or write");
  }
}
