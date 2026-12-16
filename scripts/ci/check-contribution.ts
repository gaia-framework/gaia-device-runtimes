import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

function commitId(value: string): string {
  const match = value?.match(/^[a-f0-9]{40}$/);
  if (!match) throw new Error("Expected exact PR commit IDs");
  return match[0];
}

export function checkContribution(base: string, head: string, cwd = process.cwd()): void {
  // CI copies only this file from the trusted base commit. Keep it self-contained.
  const hosted = process.platform === "linux" && process.env.RUNNER_ENVIRONMENT === "github-hosted";
  const git = hosted ? "/usr/bin/git" : "git";
  const args = ["diff", "--no-color", "--no-ext-diff", "--no-textconv", `${commitId(base)}...${commitId(head)}`];
  // git diff --check prints the offending source line. Never copy a potential secret to CI logs.
  try {
    execFileSync(git, [...args, "--check", "--"], { cwd, stdio: "ignore" });
  } catch {
    throw new Error("PR diff unavailable or contains whitespace errors (run git diff --check locally)");
  }
  let diff: string;
  try {
    diff = execFileSync(git, [...args, "--unified=0", "--", "."], {
      cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    throw new Error("PR diff could not be scanned completely");
  }
  const token = /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{82}|npm_[A-Za-z0-9]{36,255})\b/;
  const key = /^\s*-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----\s*$/;
  let inHunk = false;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) inHunk = false;
    if (line.startsWith("@@ ")) inHunk = true;
    if (inHunk && line.startsWith("+") && (token.test(line) || key.test(line.slice(1)))) {
      throw new Error("Potential credential in added PR content; inspect locally without logging the value");
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  checkContribution(process.argv[2], process.argv[3]);
}
