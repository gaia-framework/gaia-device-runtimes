import {
  execFileSync,
  type ExecFileSyncOptions,
  type ExecFileSyncOptionsWithBufferEncoding,
  type ExecFileSyncOptionsWithStringEncoding,
} from "node:child_process";

// These tools come from Ubuntu packages on both hosted runner architectures.
// Keep tools installed by actions (such as cosign) and local toolchains discoverable.
const ubuntuTools = new Map([
  ["git", "/usr/bin/git"],
  ["tar", "/usr/bin/tar"],
  ["gpg", "/usr/bin/gpg"],
  ["gh", "/usr/bin/gh"],
]);

export function runTool(program: string, args: string[], options: ExecFileSyncOptionsWithStringEncoding): string;
export function runTool(program: string, args: string[], options?: ExecFileSyncOptionsWithBufferEncoding): Buffer;
export function runTool(program: string, args: string[], options: ExecFileSyncOptions = {}): string | Buffer {
  const hosted = process.platform === "linux" && process.env.RUNNER_ENVIRONMENT === "github-hosted";
  const executable = hosted && ubuntuTools.get(program);
  if (!executable) return execFileSync(program, args, options);

  // Also constrain child lookups, e.g. gzip invoked by tar. Never retry via PATH.
  return execFileSync(executable, args, {
    ...options,
    env: { ...(options.env ?? process.env), PATH: "/usr/bin:/bin" },
  });
}
