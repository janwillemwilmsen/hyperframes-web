import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { projectDir } from "../paths.js";
import { projectExists, writeMeta } from "./projects.js";
import { spawnHyperframes } from "./spawnCli.js";
import { probeDuration } from "./audio.js";

export type RenderStatus =
  | "idle"
  | "running"
  | "done"
  | "error"
  | "cancelled";

export type RenderFormat = "mp4" | "webm" | "mov";
export type RenderQuality = "draft" | "standard" | "high";
export type RenderFps = 24 | 30 | 60;

export interface RenderParams {
  /** Flat filename (no slashes), e.g. "out.mp4" — server prefixes "renders/". */
  fileName: string;
  format: RenderFormat;
  fps: RenderFps;
  quality: RenderQuality;
  useGpu: boolean;
  useDocker: boolean;
}

export interface RenderOutput {
  fileName: string;
  /** Project-relative path, e.g. "renders/out.mp4". */
  path: string;
  sizeBytes: number;
  durationSec: number | null;
  mtime: string;
}

export interface RenderSnapshot {
  status: RenderStatus;
  params: RenderParams | null;
  startedAt: string | null;
  endedAt: string | null;
  exitCode: number | null;
  output: RenderOutput | null;
  error: string | null;
  log: string[];
}

export interface RenderEvent {
  id: number;
  type: "log" | "status";
  data: string;
}

interface InternalState {
  status: RenderStatus;
  params: RenderParams | null;
  startedAt: string | null;
  endedAt: string | null;
  exitCode: number | null;
  output: RenderOutput | null;
  error: string | null;
  log: string[];
  child: ChildProcess | null;
  events: RenderEvent[];
  subs: Set<(e: RenderEvent) => void>;
  nextId: number;
}

const states = new Map<string, InternalState>();

function getOrInit(slug: string): InternalState {
  let s = states.get(slug);
  if (!s) {
    s = {
      status: "idle",
      params: null,
      startedAt: null,
      endedAt: null,
      exitCode: null,
      output: null,
      error: null,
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

function emit(s: InternalState, ev: Omit<RenderEvent, "id">) {
  const event: RenderEvent = { id: s.nextId++, ...ev };
  s.events.push(event);
  if (s.events.length > 5000) s.events.splice(0, s.events.length - 5000);
  for (const sub of s.subs) {
    try {
      sub(event);
    } catch {
      /* ignore */
    }
  }
}

function pushLog(s: InternalState, line: string) {
  s.log.push(line);
  if (s.log.length > 1500) s.log.splice(0, s.log.length - 1500);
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
    }, 5_000);
  }
}

function snapshotJson(s: InternalState): string {
  const snap: RenderSnapshot = {
    status: s.status,
    params: s.params,
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    exitCode: s.exitCode,
    output: s.output,
    error: s.error,
    log: [...s.log],
  };
  return JSON.stringify(snap);
}

export function getSnapshot(slug: string): RenderSnapshot {
  const s = getOrInit(slug);
  return {
    status: s.status,
    params: s.params,
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    exitCode: s.exitCode,
    output: s.output,
    error: s.error,
    log: [...s.log],
  };
}

export function subscribe(
  slug: string,
  onEvent: (e: RenderEvent) => void,
  lastEventId = 0,
): () => void {
  const s = getOrInit(slug);
  for (const ev of s.events) if (ev.id > lastEventId) onEvent(ev);
  s.subs.add(onEvent);
  return () => s.subs.delete(onEvent);
}

const ALLOWED_FORMATS: ReadonlySet<RenderFormat> = new Set(["mp4", "webm", "mov"]);
const ALLOWED_QUALITIES: ReadonlySet<RenderQuality> = new Set([
  "draft",
  "standard",
  "high",
]);
const ALLOWED_FPS: ReadonlySet<number> = new Set([24, 30, 60]);

function validate(params: RenderParams): RenderParams {
  if (!params.fileName) throw new Error("fileName is required");
  if (params.fileName.includes("/") || params.fileName.includes("\\") || params.fileName.includes("..")) {
    throw new Error("fileName must be a flat name with no path separators");
  }
  if (!ALLOWED_FORMATS.has(params.format)) {
    throw new Error(`format must be one of ${[...ALLOWED_FORMATS].join(", ")}`);
  }
  if (!ALLOWED_QUALITIES.has(params.quality)) {
    throw new Error(`quality must be one of ${[...ALLOWED_QUALITIES].join(", ")}`);
  }
  if (!ALLOWED_FPS.has(params.fps)) {
    throw new Error(`fps must be one of ${[...ALLOWED_FPS].join(", ")}`);
  }
  // Ensure the filename's extension matches the format. If the user typed
  // "foo" without an extension, append it; if it has the wrong extension,
  // fail rather than silently overwrite.
  const expected = `.${params.format}`;
  if (!/\.[a-z0-9]+$/i.test(params.fileName)) {
    return { ...params, fileName: `${params.fileName}${expected}` };
  }
  if (!params.fileName.toLowerCase().endsWith(expected)) {
    throw new Error(
      `fileName extension must match format (${params.format} → expected '${expected}')`,
    );
  }
  return params;
}

export async function startRender(
  slug: string,
  raw: RenderParams,
): Promise<RenderSnapshot> {
  if (!projectExists(slug)) throw new Error(`Project '${slug}' not found`);
  const params = validate(raw);

  const s = getOrInit(slug);
  if (s.status === "running") {
    throw new Error("a render is already running for this project");
  }

  const cwd = projectDir(slug);
  const indexHtml = path.join(cwd, "index.html");
  if (!fs.existsSync(indexHtml)) {
    throw new Error("index.html is missing — generate the composition first");
  }

  await fsp.mkdir(path.join(cwd, "renders"), { recursive: true });
  const projectRel = `renders/${params.fileName}`;
  const outAbs = path.join(cwd, projectRel);

  s.status = "running";
  s.params = params;
  s.startedAt = new Date().toISOString();
  s.endedAt = null;
  s.exitCode = null;
  s.output = null;
  s.error = null;
  s.log = [];
  s.events = [];
  s.nextId = 1;
  emit(s, { type: "status", data: snapshotJson(s) });

  const args: string[] = [
    "render",
    "--output",
    projectRel,
    "--fps",
    String(params.fps),
    "--quality",
    params.quality,
    "--format",
    params.format,
  ];
  if (params.useGpu) args.push("--gpu");
  if (params.useDocker) args.push("--docker");

  pushLog(s, `$ npx hyperframes ${args.join(" ")}`);

  let child: ChildProcess;
  try {
    child = spawnHyperframes(args, {
      cwd,
      env: { ...process.env, FORCE_COLOR: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (err) {
    s.status = "error";
    s.error = (err as Error).message;
    s.endedAt = new Date().toISOString();
    pushLog(s, `[spawn failed] ${(err as Error).message}`);
    emit(s, { type: "status", data: snapshotJson(s) });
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
  child.once("error", (err) => pushLog(s, `[spawn error] ${err.message}`));
  child.once("exit", async (code, signal) => {
    s.exitCode = code ?? -1;
    s.endedAt = new Date().toISOString();
    if (s.status === "cancelled") {
      pushLog(s, `[cancelled, signal=${signal ?? ""}]`);
      // Clean up any partial file the renderer may have left behind.
      try {
        await fsp.rm(outAbs, { force: true });
      } catch {
        /* ignore */
      }
    } else if (code === 0) {
      if (fs.existsSync(outAbs)) {
        try {
          const stat = await fsp.stat(outAbs);
          const durationSec = await probeDuration(outAbs);
          s.output = {
            fileName: params.fileName,
            path: projectRel,
            sizeBytes: stat.size,
            durationSec,
            mtime: stat.mtime.toISOString(),
          };
          pushLog(
            s,
            `Wrote ${projectRel} (${stat.size} bytes${
              durationSec ? `, ${durationSec.toFixed(2)}s` : ""
            }).`,
          );
          s.status = "done";
          await writeMeta(slug, {}).catch(() => {});
        } catch (err) {
          s.status = "error";
          s.error = `failed to stat output: ${(err as Error).message}`;
          pushLog(s, `[error] ${s.error}`);
        }
      } else {
        s.status = "error";
        s.error = `render exited 0 but ${projectRel} was not written`;
        pushLog(s, `[error] ${s.error}`);
      }
    } else {
      s.status = "error";
      s.error = `render exited with code ${code}`;
    }
    s.child = null;
    emit(s, { type: "status", data: snapshotJson(s) });
  });

  return getSnapshot(slug);
}

export function cancelRender(slug: string): RenderSnapshot {
  const s = getOrInit(slug);
  if (s.status !== "running" || !s.child) return getSnapshot(slug);
  s.status = "cancelled";
  killTree(s.child);
  emit(s, { type: "status", data: snapshotJson(s) });
  return getSnapshot(slug);
}

export interface RenderFile {
  fileName: string;
  path: string;
  sizeBytes: number;
  durationSec: number | null;
  mtime: string;
  format: string;
}

export async function listRenders(slug: string): Promise<RenderFile[]> {
  if (!projectExists(slug)) throw new Error(`Project '${slug}' not found`);
  const dir = path.join(projectDir(slug), "renders");
  if (!fs.existsSync(dir)) return [];
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  const out: RenderFile[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!/\.(mp4|webm|mov)$/i.test(entry.name)) continue;
    const full = path.join(dir, entry.name);
    try {
      const stat = await fsp.stat(full);
      const durationSec = await probeDuration(full);
      out.push({
        fileName: entry.name,
        path: `renders/${entry.name}`,
        sizeBytes: stat.size,
        durationSec,
        mtime: stat.mtime.toISOString(),
        format: path.extname(entry.name).slice(1).toLowerCase(),
      });
    } catch {
      /* ignore */
    }
  }
  out.sort((a, b) => b.mtime.localeCompare(a.mtime));
  return out;
}

export async function deleteRender(slug: string, fileName: string): Promise<void> {
  if (!fileName || fileName.includes("/") || fileName.includes("\\") || fileName.includes("..")) {
    throw new Error("invalid fileName");
  }
  if (!/\.(mp4|webm|mov)$/i.test(fileName)) {
    throw new Error("only mp4/webm/mov can be deleted");
  }
  const target = path.join(projectDir(slug), "renders", fileName);
  await fsp.rm(target, { force: true });
  await writeMeta(slug, {}).catch(() => {});
}

function cleanup() {
  for (const s of states.values()) {
    if (s.child) killTree(s.child);
  }
}
process.once("SIGINT", cleanup);
process.once("SIGTERM", cleanup);
process.once("exit", cleanup);
