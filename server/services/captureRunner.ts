import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { config } from "../config.js";
import { projectDir } from "../paths.js";
import { projectExists } from "./projects.js";
import { spawnHyperframes } from "./spawnCli.js";

export type CaptureStatus =
  | "idle"
  | "running"
  | "done"
  | "error"
  | "cancelled";

export interface CaptureEvent {
  /** Monotonically increasing per-state event id; useful for replay. */
  id: number;
  type: "log" | "status";
  /** "log" → message; "status" → JSON status snapshot string */
  data: string;
}

export interface CaptureSnapshot {
  status: CaptureStatus;
  url: string | null;
  startedAt: string | null;
  endedAt: string | null;
  exitCode: number | null;
  log: string[];
}

interface InternalState {
  status: CaptureStatus;
  url: string | null;
  startedAt: string | null;
  endedAt: string | null;
  exitCode: number | null;
  log: string[];
  child: ChildProcess | null;
  events: CaptureEvent[];
  subs: Set<(e: CaptureEvent) => void>;
  nextId: number;
}

const states = new Map<string, InternalState>();

function getOrInit(slug: string): InternalState {
  let s = states.get(slug);
  if (!s) {
    s = {
      status: "idle",
      url: null,
      startedAt: null,
      endedAt: null,
      exitCode: null,
      log: [],
      child: null,
      events: [],
      subs: new Set(),
      nextId: 1,
    };
    states.set(slug, s);
  }
  return s;
}

function emit(s: InternalState, ev: Omit<CaptureEvent, "id">) {
  const event: CaptureEvent = { id: s.nextId++, ...ev };
  s.events.push(event);
  // Keep last 1000 events to bound memory.
  if (s.events.length > 1000) s.events.splice(0, s.events.length - 1000);
  for (const sub of s.subs) {
    try {
      sub(event);
    } catch {
      /* never let a bad subscriber break the runner */
    }
  }
}

function statusBlob(s: InternalState): string {
  const snap: CaptureSnapshot = {
    status: s.status,
    url: s.url,
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    exitCode: s.exitCode,
    log: [...s.log],
  };
  return JSON.stringify(snap);
}

function pushLog(s: InternalState, line: string) {
  s.log.push(line);
  if (s.log.length > 2000) s.log.splice(0, s.log.length - 2000);
  emit(s, { type: "log", data: line });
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
    }, 2500);
  }
}

export function getSnapshot(slug: string): CaptureSnapshot {
  const s = getOrInit(slug);
  return {
    status: s.status,
    url: s.url,
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    exitCode: s.exitCode,
    log: [...s.log],
  };
}

/**
 * Subscribe to capture events. Pass `lastEventId` to receive backlogged events
 * with `id > lastEventId` (replay on reconnect). Returns an unsubscribe fn.
 */
export function subscribe(
  slug: string,
  onEvent: (e: CaptureEvent) => void,
  lastEventId = 0,
): () => void {
  const s = getOrInit(slug);
  // Replay missed events first.
  for (const ev of s.events) {
    if (ev.id > lastEventId) onEvent(ev);
  }
  s.subs.add(onEvent);
  return () => s.subs.delete(onEvent);
}

export interface StartOptions {
  url: string;
}

export function startCapture(slug: string, opts: StartOptions): CaptureSnapshot {
  if (!projectExists(slug)) {
    throw new Error(`Project '${slug}' does not exist`);
  }
  if (!opts.url || !/^https?:\/\//i.test(opts.url)) {
    throw new Error("url must be an http(s) URL");
  }
  const s = getOrInit(slug);
  if (s.status === "running") {
    throw new Error("a capture is already running for this project");
  }

  // Reset state for a new run.
  s.status = "running";
  s.url = opts.url;
  s.startedAt = new Date().toISOString();
  s.endedAt = null;
  s.exitCode = null;
  s.log = [];
  s.events = [];
  s.nextId = 1;
  emit(s, { type: "status", data: statusBlob(s) });

  pushLog(
    s,
    `$ npx hyperframes capture ${opts.url}` +
      (config.geminiApiKey ? "  (Gemini vision enabled)" : ""),
  );

  const cwd = projectDir(slug);
  const env: NodeJS.ProcessEnv = { ...process.env, FORCE_COLOR: "1" };
  if (config.geminiApiKey) env.GEMINI_API_KEY = config.geminiApiKey;

  let child: ChildProcess;
  try {
    child = spawnHyperframes(["capture", opts.url], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (err) {
    s.status = "error";
    s.endedAt = new Date().toISOString();
    pushLog(s, `[spawn failed] ${(err as Error).message}`);
    emit(s, { type: "status", data: statusBlob(s) });
    return getSnapshot(slug);
  }
  s.child = child;

  child.stdout?.on("data", (b: Buffer) => {
    for (const line of b.toString().split(/\r?\n/)) {
      if (line) pushLog(s, line);
    }
  });
  child.stderr?.on("data", (b: Buffer) => {
    for (const line of b.toString().split(/\r?\n/)) {
      if (line) pushLog(s, `stderr: ${line}`);
    }
  });
  child.once("error", (err) => {
    pushLog(s, `[spawn error] ${err.message}`);
  });
  child.once("exit", (code, signal) => {
    s.exitCode = code ?? -1;
    s.endedAt = new Date().toISOString();
    if (s.status === "cancelled") {
      pushLog(s, `[cancelled, signal=${signal ?? ""}]`);
    } else if (code === 0) {
      s.status = "done";
      pushLog(s, "[capture complete]");
    } else {
      s.status = "error";
      pushLog(s, `[exited code=${code} signal=${signal ?? ""}]`);
    }
    s.child = null;
    emit(s, { type: "status", data: statusBlob(s) });
  });

  return getSnapshot(slug);
}

export function cancelCapture(slug: string): CaptureSnapshot {
  const s = getOrInit(slug);
  if (s.status !== "running" || !s.child) return getSnapshot(slug);
  s.status = "cancelled";
  killTree(s.child);
  emit(s, { type: "status", data: statusBlob(s) });
  return getSnapshot(slug);
}

// Best-effort cleanup on shutdown.
function cleanup() {
  for (const s of states.values()) {
    if (s.child) killTree(s.child);
  }
}
process.once("SIGINT", cleanup);
process.once("SIGTERM", cleanup);
process.once("exit", cleanup);
