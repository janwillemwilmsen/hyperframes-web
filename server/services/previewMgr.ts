import { spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import { config } from "../config.js";
import { projectDir } from "../paths.js";
import { projectExists } from "./projects.js";
import { spawnHyperframes } from "./spawnCli.js";

export interface PreviewState {
  slug: string | null;
  port: number;
  running: boolean;
  pid: number | null;
  startedAt: string | null;
  recentLog: string[];
}

interface Internal {
  child: ChildProcess | null;
  slug: string | null;
  startedAt: string | null;
  // last 200 lines, newest at the end
  log: string[];
}

const state: Internal = {
  child: null,
  slug: null,
  startedAt: null,
  log: [],
};

function pushLog(line: string) {
  state.log.push(line);
  if (state.log.length > 200) state.log.splice(0, state.log.length - 200);
}

function tryConnect(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    let resolved = false;
    const done = (ok: boolean) => {
      if (resolved) return;
      resolved = true;
      socket.destroy();
      resolve(ok);
    };
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    setTimeout(() => done(false), 500);
  });
}

async function waitForPort(port: number, timeoutMs = 60_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await tryConnect(port)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview server on port ${port} did not start within ${timeoutMs}ms`);
}

function killChild(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (!child.pid || child.exitCode !== null) return resolve();
    if (process.platform === "win32") {
      // Tree-kill — preview may spawn chrome-headless-shell etc.
      spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    } else {
      child.kill("SIGTERM");
      // Hard fallback after 3s
      setTimeout(() => {
        if (child.exitCode === null) child.kill("SIGKILL");
      }, 3000);
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    child.once("exit", finish);
    setTimeout(finish, 5000);
  });
}

export async function startPreview(slug: string): Promise<PreviewState> {
  if (!projectExists(slug)) {
    throw new Error(`Project '${slug}' does not exist`);
  }
  // Single preview at a time. Even if it's the same slug, restart for a clean state.
  await stopPreview();

  const dir = projectDir(slug);
  const port = config.previewPort;

  state.log.length = 0;
  pushLog(`$ npx hyperframes preview "${dir}" --port ${port}`);

  const proc = spawnHyperframes(
    ["preview", dir, "--port", String(port)],
    {
      cwd: config.root,
      env: { ...process.env, FORCE_COLOR: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  state.child = proc;
  state.slug = slug;
  state.startedAt = new Date().toISOString();

  proc.stdout?.on("data", (b: Buffer) => {
    for (const line of b.toString().split(/\r?\n/)) {
      if (line) pushLog(line);
    }
  });
  proc.stderr?.on("data", (b: Buffer) => {
    for (const line of b.toString().split(/\r?\n/)) {
      if (line) pushLog(`stderr: ${line}`);
    }
  });
  proc.once("exit", (code) => {
    pushLog(`[preview exited code=${code ?? "null"}]`);
    if (proc === state.child) {
      state.child = null;
      state.slug = null;
      state.startedAt = null;
    }
  });
  proc.once("error", (err) => {
    pushLog(`[spawn error] ${err.message}`);
  });

  try {
    await waitForPort(port);
  } catch (err) {
    // If the port never came up, the child is half-dead; clean it up.
    await stopPreview();
    throw err;
  }
  return getStatus();
}

export async function stopPreview(): Promise<void> {
  if (state.child) {
    await killChild(state.child);
  }
  state.child = null;
  state.slug = null;
  state.startedAt = null;
}

export function getStatus(): PreviewState {
  const running = !!state.child && state.child.exitCode === null;
  return {
    slug: state.slug,
    port: config.previewPort,
    running,
    pid: running ? (state.child?.pid ?? null) : null,
    startedAt: state.startedAt,
    recentLog: [...state.log],
  };
}

// Best-effort cleanup so killing the API doesn't leave an orphan preview.
function cleanup() {
  if (state.child) {
    void killChild(state.child);
  }
}
process.once("SIGINT", cleanup);
process.once("SIGTERM", cleanup);
process.once("exit", cleanup);
