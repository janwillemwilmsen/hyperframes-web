import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import fsp from "node:fs/promises";
import crypto from "node:crypto";
import { projectDir } from "../paths.js";
import { projectExists, writeMeta } from "./projects.js";
import { spawnHyperframes } from "./spawnCli.js";
import { probeDuration } from "./audio.js";
import { PYTHON_CMD, edgeTtsScriptPath, type TtsEngine } from "./voices.js";

export type TtsStatus =
  | "idle"
  | "running"
  | "done"
  | "error"
  | "cancelled";

export interface TtsParams {
  text: string;
  voice?: string;
  /** Kokoro: speed multiplier (e.g. 1.0). Edge: ignored — use rate. */
  speed?: number;
  /** Edge only — speech rate as a percent string ("+0%", "+10%", "-15%"). */
  rate?: string;
  /** Filename relative to the project root, e.g. "narration.wav". */
  fileName: string;
  /** Synthesis backend. Default: "kokoro". */
  engine?: TtsEngine;
}

export interface TtsOutput {
  fileName: string;
  path: string;
  sizeBytes: number;
  durationSec: number | null;
  mtime: string;
}

export interface TtsSnapshot {
  status: TtsStatus;
  params: TtsParams | null;
  startedAt: string | null;
  endedAt: string | null;
  exitCode: number | null;
  output: TtsOutput | null;
  error: string | null;
  log: string[];
}

export interface TtsEvent {
  id: number;
  type: "log" | "status";
  data: string;
}

interface InternalState {
  status: TtsStatus;
  params: TtsParams | null;
  startedAt: string | null;
  endedAt: string | null;
  exitCode: number | null;
  output: TtsOutput | null;
  error: string | null;
  log: string[];
  child: ChildProcess | null;
  events: TtsEvent[];
  subs: Set<(e: TtsEvent) => void>;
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

function emit(s: InternalState, ev: Omit<TtsEvent, "id">) {
  const event: TtsEvent = { id: s.nextId++, ...ev };
  s.events.push(event);
  if (s.events.length > 1000) s.events.splice(0, s.events.length - 1000);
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
  if (s.log.length > 500) s.log.splice(0, s.log.length - 500);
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
    }, 3000);
  }
}

function snapshotJson(s: InternalState): string {
  const snap: TtsSnapshot = {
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

export function getSnapshot(slug: string): TtsSnapshot {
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
  onEvent: (e: TtsEvent) => void,
  lastEventId = 0,
): () => void {
  const s = getOrInit(slug);
  for (const ev of s.events) if (ev.id > lastEventId) onEvent(ev);
  s.subs.add(onEvent);
  return () => s.subs.delete(onEvent);
}

function validateFileName(fileName: string): string {
  if (!fileName) throw new Error("fileName is required");
  if (fileName.includes("/") || fileName.includes("\\") || fileName.includes("..")) {
    throw new Error("fileName must be a flat name with no path separators");
  }
  if (!/\.(wav|mp3|m4a|ogg|flac)$/i.test(fileName)) {
    throw new Error("fileName must end in .wav, .mp3, .m4a, .ogg, or .flac");
  }
  return fileName;
}

export async function startTts(
  slug: string,
  params: TtsParams,
): Promise<TtsSnapshot> {
  if (!projectExists(slug)) throw new Error(`Project '${slug}' not found`);
  if (!params.text || !params.text.trim()) throw new Error("text is required");
  const fileName = validateFileName(params.fileName);

  const s = getOrInit(slug);
  if (s.status === "running") {
    throw new Error("a TTS run is already in flight for this project");
  }

  const cwd = projectDir(slug);
  const outPath = path.join(cwd, fileName);

  s.status = "running";
  s.params = { ...params, fileName, engine: params.engine === "edge" ? "edge" : "kokoro" };
  s.startedAt = new Date().toISOString();
  s.endedAt = null;
  s.exitCode = null;
  s.output = null;
  s.error = null;
  s.log = [];
  s.events = [];
  s.nextId = 1;
  emit(s, { type: "status", data: snapshotJson(s) });

  // Write the text to a temp file and pass that path as the CLI's first arg.
  // Inlining multi-line text breaks under cmd.exe /c on Windows (newlines
  // truncate the command), which causes flags like --output and --voice to
  // be silently dropped.
  const textFile = path.join(
    os.tmpdir(),
    `hyperframes-tts-${crypto.randomBytes(8).toString("hex")}.txt`,
  );
  try {
    await fsp.writeFile(textFile, params.text, "utf8");
  } catch (err) {
    s.status = "error";
    s.error = `failed to write tts input: ${(err as Error).message}`;
    s.endedAt = new Date().toISOString();
    pushLog(s, `[error] ${s.error}`);
    emit(s, { type: "status", data: snapshotJson(s) });
    return getSnapshot(slug);
  }

  const engine: TtsEngine = params.engine === "edge" ? "edge" : "kokoro";

  let child: ChildProcess;
  try {
    if (engine === "edge") {
      const args = [
        edgeTtsScriptPath(),
        textFile,
        "--out",
        path.join(cwd, fileName),
      ];
      if (params.voice) args.push("--voice", params.voice);
      if (params.rate) args.push("--rate", params.rate);
      pushLog(
        s,
        `$ ${PYTHON_CMD} edge-tts.py <${params.text.length} chars>` +
          (params.voice ? ` --voice ${params.voice}` : "") +
          (params.rate ? ` --rate ${params.rate}` : "") +
          ` --out ${fileName}`,
      );
      child = spawn(PYTHON_CMD, args, {
        cwd,
        env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } else {
      const args = ["tts", textFile, "--output", fileName];
      if (params.voice) args.push("--voice", params.voice);
      if (params.speed !== undefined && params.speed !== 1.0) {
        args.push("--speed", String(params.speed));
      }
      pushLog(
        s,
        `$ npx hyperframes tts <${params.text.length} chars>` +
          (params.voice ? ` --voice ${params.voice}` : "") +
          (params.speed !== undefined && params.speed !== 1.0
            ? ` --speed ${params.speed}`
            : "") +
          ` --output ${fileName}`,
      );
      child = spawnHyperframes(args, {
        cwd,
        env: { ...process.env, FORCE_COLOR: "1" },
        stdio: ["ignore", "pipe", "pipe"],
      });
    }
  } catch (err) {
    s.status = "error";
    s.error = (err as Error).message;
    s.endedAt = new Date().toISOString();
    pushLog(s, `[spawn failed] ${(err as Error).message}`);
    emit(s, { type: "status", data: snapshotJson(s) });
    await fsp.rm(textFile, { force: true }).catch(() => {});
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
  child.once("exit", async (code, signal) => {
    s.exitCode = code ?? -1;
    s.endedAt = new Date().toISOString();
    await fsp.rm(textFile, { force: true }).catch(() => {});
    if (s.status === "cancelled") {
      pushLog(s, `[cancelled, signal=${signal ?? ""}]`);
    } else if (code === 0) {
      // Confirm the file exists and probe its duration.
      if (fs.existsSync(outPath)) {
        try {
          const stat = await fsp.stat(outPath);
          const durationSec = await probeDuration(outPath);
          s.output = {
            fileName,
            path: fileName, // project-relative
            sizeBytes: stat.size,
            durationSec,
            mtime: stat.mtime.toISOString(),
          };
          pushLog(
            s,
            `Saved ${fileName} (${stat.size} bytes${
              durationSec ? `, ${durationSec.toFixed(2)}s duration` : ""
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
        s.error = `tts exited 0 but ${fileName} was not written`;
        pushLog(s, `[error] ${s.error}`);
      }
    } else {
      s.status = "error";
      s.error = `tts exited with code ${code}`;
      pushLog(s, `[exited code=${code} signal=${signal ?? ""}]`);
    }
    s.child = null;
    emit(s, { type: "status", data: snapshotJson(s) });
  });

  return getSnapshot(slug);
}

export function cancelTts(slug: string): TtsSnapshot {
  const s = getOrInit(slug);
  if (s.status !== "running" || !s.child) return getSnapshot(slug);
  s.status = "cancelled";
  killTree(s.child);
  emit(s, { type: "status", data: snapshotJson(s) });
  return getSnapshot(slug);
}

export interface NarrationFile {
  fileName: string;
  path: string;
  sizeBytes: number;
  durationSec: number | null;
  mtime: string;
}

/** List all audio files at the project root (the canonical narration.wav and any variants). */
export async function listNarration(slug: string): Promise<NarrationFile[]> {
  if (!projectExists(slug)) throw new Error(`Project '${slug}' not found`);
  const cwd = projectDir(slug);
  const entries = await fsp.readdir(cwd, { withFileTypes: true }).catch(() => []);
  const out: NarrationFile[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!/\.(wav|mp3|m4a|ogg|flac)$/i.test(entry.name)) continue;
    const full = path.join(cwd, entry.name);
    try {
      const stat = await fsp.stat(full);
      const durationSec = await probeDuration(full);
      out.push({
        fileName: entry.name,
        path: entry.name,
        sizeBytes: stat.size,
        durationSec,
        mtime: stat.mtime.toISOString(),
      });
    } catch {
      /* ignore unreadable */
    }
  }
  out.sort((a, b) => {
    // Canonical narration.wav first, then by mtime desc.
    if (a.fileName === "narration.wav") return -1;
    if (b.fileName === "narration.wav") return 1;
    return b.mtime.localeCompare(a.mtime);
  });
  return out;
}

export async function deleteNarration(
  slug: string,
  fileName: string,
): Promise<void> {
  validateFileName(fileName);
  const cwd = projectDir(slug);
  const target = path.join(cwd, fileName);
  await fsp.rm(target, { force: true });
  await writeMeta(slug, {}).catch(() => {});
}

// Cleanup hooks.
function cleanup() {
  for (const s of states.values()) {
    if (s.child) killTree(s.child);
  }
}
process.once("SIGINT", cleanup);
process.once("SIGTERM", cleanup);
process.once("exit", cleanup);
