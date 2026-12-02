import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { repository } from "./platform.ts";

interface GitRef { object: { sha: string; type: string } }
interface Release { name: string; draft: boolean; prerelease: boolean; body: string; html_url: string }

export async function publishPlatform(version: string, sha: string, notes: string): Promise<void> {
  const tag = `v${version}`;
  const token = process.env.GH_TOKEN;
  if (!token || process.env.GITHUB_REPOSITORY !== repository || process.env.GITHUB_REF !== "refs/heads/main" ||
      process.env.GITHUB_EVENT_NAME !== "workflow_dispatch" || process.env.GITHUB_SHA !== sha ||
      !/^[a-f0-9]{40}$/.test(sha) || !/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag)) {
    throw new Error("Expected the reviewed official main dispatch");
  }
  const base = `https://api.github.com/repos/${repository}`;
  async function api<T>(endpoint: string, payload?: object, allowMissing = false): Promise<T | null> {
    const response = await fetch(base + endpoint, {
      method: payload ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json" },
      body: payload ? JSON.stringify(payload) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (allowMissing && response.status === 404) return null;
    if (!response.ok) throw new Error(`GitHub returned ${response.status} for ${endpoint}`);
    return await response.json() as T;
  }

  if ((await api<{ private: boolean }>(""))?.private !== false || (await api<GitRef>("/git/ref/heads/main"))?.object?.sha !== sha) {
    throw new Error("Only the current public main commit can be released");
  }

  // Claim an immutable lightweight tag before creating the release. On a race or interrupted
  // response, a subsequent run verifies the existing tag and release before proceeding.
  const ref = await api<GitRef>(`/git/ref/tags/${tag}`, undefined, true);
  if (!ref) await api("/git/refs", { ref: `refs/tags/${tag}`, sha });
  else if (ref.object.type !== "commit" || ref.object.sha !== sha) throw new Error(`Conflicting tag ${tag}`);

  const release = await api<Release>(`/releases/tags/${tag}`, undefined, true);
  if (release) {
    if (release.draft !== false || release.prerelease !== false || release.name !== tag || release.body?.replace(/\r\n/g, "\n").trimEnd() !== notes) {
      throw new Error(`Existing ${tag} release differs from the verified component list`);
    }
    console.log(`Verified existing release ${release.html_url}`);
  } else {
    await api("/releases", { tag_name: tag, target_commitish: sha, name: tag, body: notes, make_latest: "true" });
    console.log(`Published https://github.com/${repository}/releases/tag/${tag}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [version, sha, notesFile] = process.argv.slice(2);
  await publishPlatform(version, sha, readFileSync(notesFile, "utf8").trimEnd());
}
