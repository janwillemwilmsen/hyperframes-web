import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { projectDir } from "../paths.js";
import { projectExists, writeMeta } from "./projects.js";
import { spawnHyperframes } from "./spawnCli.js";

export type TranscribeStatus =
  | "idle"
  | "running"
  | "done"
  | "error"
  | "cancelled";

export interface TranscribeParams {
  /** Audio file relative to the project root, e.g. "narration.wav". */
  audioFile: string;
  /** Whisper model preset — passed straight through to the CLI. */
  model?: string;
  /** Language hint — passed through to whisper. */
  language?: string;
}

export interface TranscribeOutput {
  /** Always "transcript.json" — the CLI hard-codes the filename. */
  fileName: string;
  path: string;
  sizeBytes: number;
  wordCount: number | null;
  durationSec: number | null;
  mtime: string;
}

export interface TranscribeSnapshot {
  status: TranscribeStatus;
  params: TranscribeParams | null;
  startedAt: string | null;
  endedAt: string | null;
  exitCode: number | null;
  output: TranscribeOutput | null;
  error: string | null;
  log: string[];
}

export interface TranscribeEvent {
  id: number;
  type: "log" | "status";
  data: string;
}

interface InternalState {
  status: TranscribeStatus;
  params: TranscribeParams | null;
  startedAt: string | null;
  endedAt: string | null;
  exitCode: number | null;
  output: TranscribeOutput | null;
  error: string | null;
  log: string[];
  child: ChildProcess | null;
  events: TranscribeEvent[];
  subs: Set<(e: TranscribeEvent) => void>;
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

function emit(s: InternalState, ev: Omit<TranscribeEvent, "id">) {
  const event: TranscribeEvent = { id: s.nextId++, ...ev };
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
  const snap: TranscribeSnapshot = {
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

export function getSnapshot(slug: string): TranscribeSnapshot {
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
  onEvent: (e: TranscribeEvent) => void,
  lastEventId = 0,
): () => void {
  const s = getOrInit(slug);
  for (const ev of s.events) if (ev.id > lastEventId) onEvent(ev);
  s.subs.add(onEvent);
  return () => s.subs.delete(onEvent);
}

function validateAudioFile(name: string): string {
  if (!name) throw new Error("audioFile is required");
  if (name.includes("/") || name.includes("\\") || name.includes("..")) {
    throw new Error("audioFile must be a flat name with no path separators");
  }
  if (!/\.(wav|mp3|m4a|ogg|flac|mp4|webm|mov)$/i.test(name)) {
    throw new Error(
      "audioFile must be an audio/video file the CLI can transcribe",
    );
  }
  return name;
}

export async function startTranscribe(
  slug: string,
  params: TranscribeParams,
): Promise<TranscribeSnapshot> {
  if (!projectExists(slug)) throw new Error(`Project '${slug}' not found`);
  const audioFile = validateAudioFile(params.audioFile);
  const cwd = projectDir(slug);
  const audioAbs = path.join(cwd, audioFile);
  if (!fs.existsSync(audioAbs)) {
    throw new Error(`Audio file '${audioFile}' not found in project`);
  }

  const s = getOrInit(slug);
  if (s.status === "running") {
    throw new Error("a transcribe run is already in flight for this project");
  }

  s.status = "running";
  s.params = { ...params, audioFile };
  s.startedAt = new Date().toISOString();
  s.endedAt = null;
  s.exitCode = null;
  s.output = null;
  s.error = null;
  s.log = [];
  s.events = [];
  s.nextId = 1;
  emit(s, { type: "status", data: snapshotJson(s) });

  const args = ["transcribe", audioFile];
  if (params.model) args.push("--model", params.model);
  if (params.language) args.push("--language", params.language);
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
  child.once("error", (err) => {
    pushLog(s, `[spawn error] ${err.message}`);
  });
  child.once("exit", async (code, signal) => {
    s.exitCode = code ?? -1;
    s.endedAt = new Date().toISOString();
    if (s.status === "cancelled") {
      pushLog(s, `[cancelled, signal=${signal ?? ""}]`);
    } else if (code === 0) {
      const transcriptAbs = path.join(cwd, "transcript.json");
      if (fs.existsSync(transcriptAbs)) {
        try {
          const stat = await fsp.stat(transcriptAbs);
          const meta = await readTranscriptMeta(transcriptAbs);
          s.output = {
            fileName: "transcript.json",
            path: "transcript.json",
            sizeBytes: stat.size,
            wordCount: meta.wordCount,
            durationSec: meta.durationSec,
            mtime: stat.mtime.toISOString(),
          };
          pushLog(
            s,
            `Wrote transcript.json (${stat.size} bytes` +
              (meta.wordCount !== null ? `, ${meta.wordCount} words` : "") +
              (meta.durationSec !== null
                ? `, ${meta.durationSec.toFixed(2)}s span`
                : "") +
              ").",
          );
          s.status = "done";
          await writeMeta(slug, {}).catch(() => {});
        } catch (err) {
          s.status = "error";
          s.error = `failed to inspect transcript: ${(err as Error).message}`;
          pushLog(s, `[error] ${s.error}`);
        }
      } else {
        s.status = "error";
        s.error = "transcribe exited 0 but transcript.json was not written";
        pushLog(s, `[error] ${s.error}`);
      }
    } else {
      s.status = "error";
      s.error = `transcribe exited with code ${code}`;
      pushLog(s, `[exited code=${code} signal=${signal ?? ""}]`);
    }
    s.child = null;
    emit(s, { type: "status", data: snapshotJson(s) });
  });

  return getSnapshot(slug);
}

export function cancelTranscribe(slug: string): TranscribeSnapshot {
  const s = getOrInit(slug);
  if (s.status !== "running" || !s.child) return getSnapshot(slug);
  s.status = "cancelled";
  killTree(s.child);
  emit(s, { type: "status", data: snapshotJson(s) });
  return getSnapshot(slug);
}

export interface TranscriptWord {
  text: string;
  start: number;
  end: number;
}

export interface Transcript {
  words: TranscriptWord[];
  durationSec: number;
}

async function readTranscriptMeta(absPath: string): Promise<{
  wordCount: number | null;
  durationSec: number | null;
}> {
  try {
    const raw = await fsp.readFile(absPath, "utf8");
    const parsed = JSON.parse(raw);
    const words = extractWords(parsed);
    if (words.length === 0) return { wordCount: 0, durationSec: null };
    const last = words[words.length - 1]!;
    return { wordCount: words.length, durationSec: last.end ?? null };
  } catch {
    return { wordCount: null, durationSec: null };
  }
}

/**
 * The CLI normalises transcript JSON into `{words: [{text,start,end}]}` but
 * also accepts arrays-at-root or `{segments: ...}`. Be lenient.
 */
function extractWords(parsed: unknown): TranscriptWord[] {
  const candidates: unknown[] = [];
  if (Array.isArray(parsed)) candidates.push(parsed);
  if (parsed && typeof parsed === "object") {
    const o = parsed as Record<string, unknown>;
    if (Array.isArray(o.words)) candidates.push(o.words);
    if (Array.isArray(o.segments)) candidates.push(o.segments);
  }
  for (const arr of candidates) {
    if (!Array.isArray(arr)) continue;
    const out: TranscriptWord[] = [];
    for (const it of arr) {
      if (!it || typeof it !== "object") continue;
      const o = it as Record<string, unknown>;
      const text = String(o.text ?? o.word ?? "").trim();
      const start = Number(o.start);
      const end = Number(o.end ?? o.stop);
      if (text && Number.isFinite(start) && Number.isFinite(end)) {
        out.push({ text, start, end });
      }
    }
    if (out.length > 0) return out;
  }
  return [];
}

export async function readTranscript(slug: string): Promise<Transcript | null> {
  const cwd = projectDir(slug);
  const abs = path.join(cwd, "transcript.json");
  if (!fs.existsSync(abs)) return null;
  const raw = await fsp.readFile(abs, "utf8");
  const parsed = JSON.parse(raw);
  const words = extractWords(parsed);
  const durationSec =
    words.length > 0 ? words[words.length - 1]!.end : 0;
  return { words, durationSec };
}

export async function deleteTranscript(slug: string): Promise<void> {
  const cwd = projectDir(slug);
  await fsp.rm(path.join(cwd, "transcript.json"), { force: true });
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
