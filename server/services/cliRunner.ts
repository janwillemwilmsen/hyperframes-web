import { spawn, type ChildProcess } from "node:child_process";
import type { WebSocket } from "ws";
import { config } from "../config.js";
import { projectDir } from "../paths.js";
import { projectExists } from "./projects.js";
import { spawnHyperframes } from "./spawnCli.js";

interface IncomingRun {
  args: string;
  slug?: string;
}
interface IncomingKill {
  kill: true;
}

function tokenize(input: string): string[] {
  if (/[;&|<>`$]/.test(input)) {
    throw new Error("disallowed shell character");
  }
  const tokens: string[] = [];
  // Match double-quoted, single-quoted, or bare runs.
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) {
    tokens.push(m[1] ?? m[2] ?? m[3] ?? "");
  }
  return tokens.filter(Boolean);
}

function killTree(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
  } else {
    try {
      child.kill("SIGTERM");
    } catch {
      /* ignore */
    }
    setTimeout(() => {
      if (child.exitCode === null) {
        try {
          child.kill("SIGKILL");
        } catch {
          /* ignore */
        }
      }
    }, 2000);
  }
}

export function attachCliRunner(ws: WebSocket): void {
  let child: ChildProcess | null = null;

  const send = (obj: unknown) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
  };

  send({
    type: "info",
    message:
      "HyperFrames CLI runner. Send {args:'<subcommand ...>', slug?:'...'} to run `npx hyperframes <args>`.",
  });

  ws.on("message", (raw) => {
    let msg: IncomingRun | IncomingKill;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      send({ type: "error", message: "invalid json" });
      return;
    }

    if ("kill" in msg && msg.kill) {
      if (child) killTree(child);
      else send({ type: "info", message: "no command running" });
      return;
    }

    if (child) {
      send({ type: "error", message: "command already running" });
      return;
    }

    let tokens: string[];
    try {
      tokens = tokenize(String((msg as IncomingRun).args ?? ""));
    } catch (err) {
      send({ type: "error", message: (err as Error).message });
      return;
    }
    if (tokens.length === 0) {
      send({ type: "error", message: "empty command" });
      return;
    }

    let cwd = config.root;
    const slug = (msg as IncomingRun).slug;
    if (slug) {
      try {
        if (!projectExists(slug)) {
          send({ type: "error", message: `unknown project: ${slug}` });
          return;
        }
        cwd = projectDir(slug);
      } catch (err) {
        send({ type: "error", message: (err as Error).message });
        return;
      }
    }

    const cmdLine = `npx hyperframes ${tokens.join(" ")}`;
    send({ type: "stdout", data: `$ ${cmdLine}\r\n` });

    try {
      child = spawnHyperframes(tokens, {
        cwd,
        env: { ...process.env, FORCE_COLOR: "1" },
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      send({ type: "error", message: (err as Error).message });
      child = null;
      return;
    }

    child.stdout?.on("data", (b: Buffer) =>
      send({ type: "stdout", data: b.toString() }),
    );
    child.stderr?.on("data", (b: Buffer) =>
      send({ type: "stderr", data: b.toString() }),
    );
    child.once("error", (err) => {
      send({ type: "error", message: err.message });
    });
    child.once("exit", (code, signal) => {
      send({ type: "exit", code: code ?? -1, signal: signal ?? null });
      child = null;
    });
  });

  ws.on("close", () => {
    if (child) killTree(child);
  });
}
