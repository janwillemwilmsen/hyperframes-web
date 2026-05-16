import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { execa, type Options as ExecaOptions } from "execa";

export type ExecCapture = Awaited<ReturnType<typeof execa>>;

/**
 * Spawn `npx hyperframes <args...>` in a way that works cross-platform.
 *
 * On Windows, Node's `child_process.spawn` cannot directly launch `.cmd` files
 * since Node 18 (`spawn EINVAL`). We route through `cmd.exe /c` instead, which
 * also gets us proper PATH resolution for `npx.cmd`.
 *
 * Args MUST be pre-validated for shell metacharacters by the caller — every
 * caller in this codebase tokenizes via the cliRunner regex which rejects
 * `; & | < > ` $`.
 */
export function spawnHyperframes(
  args: string[],
  opts: SpawnOptions = {},
): ChildProcess {
  if (process.platform === "win32") {
    const tokens = ["npx", "hyperframes", ...args];
    const cmdLine = tokens
      .map((t) => (/[\s"]/.test(t) ? `"${t.replace(/"/g, '\\"')}"` : t))
      .join(" ");
    return spawn("cmd.exe", ["/d", "/s", "/c", cmdLine], {
      windowsHide: true,
      ...opts,
    });
  }
  return spawn("npx", ["hyperframes", ...args], opts);
}

/**
 * Cross-platform `npx hyperframes <args>` that returns the captured output
 * (stdout, stderr, exit code) instead of streaming. Use for short-lived
 * commands like `lint --json` and `inspect --json`.
 *
 * Args MUST be pre-validated for shell metacharacters.
 */
export async function execHyperframes(
  args: string[],
  opts: ExecaOptions = {},
): Promise<ExecCapture> {
  if (process.platform === "win32") {
    const tokens = ["npx", "hyperframes", ...args];
    const cmdLine = tokens
      .map((t) => (/[\s"]/.test(t) ? `"${t.replace(/"/g, '\\"')}"` : t))
      .join(" ");
    return execa("cmd.exe", ["/d", "/s", "/c", cmdLine], {
      reject: false,
      windowsHide: true,
      ...opts,
    });
  }
  return execa("npx", ["hyperframes", ...args], { reject: false, ...opts });
}
