/**
 * Aligns a word-level transcript to existing structure (storyboard beats or
 * script sections) and produces re-timing proposals.
 *
 * Strategy: pick the (N-1) largest inter-word gaps in the transcript as
 * boundaries between N chunks. Then map chunks 1:1 to the structure by index.
 * No text matching — the user reviews the proposal in the UI before applying.
 *
 * Why gap-based instead of text-matching: copy text on-screen often differs
 * from what's spoken (headlines vs prose), and copy may be in a different
 * language than the chosen TTS voice. Pause detection is language-agnostic.
 */
import path from "node:path";
import fsp from "node:fs/promises";
import { projectDir } from "../paths.js";
import { readTranscript, type Transcript } from "./transcribeRunner.js";
import { parseStoryboard, type ParsedStoryboard } from "./storyboardParser.js";
import { readDoc, writeDoc } from "./markdownDocs.js";

export interface AlignedSlot {
  /** 1-based slot number (beat index, or 1..M for script sections). */
  index: number;
  title: string;
  oldStartSec: number | null;
  oldDurationSec: number | null;
  newStartSec: number;
  newDurationSec: number;
  transcriptText: string;
}

export interface AlignmentReport {
  totalDurationSec: number;
  /** Number of natural pause gaps detected (≥ MIN_PAUSE_SEC). */
  detectedGaps: number;
  /** Number of slots being aligned (beats or sections). */
  slotCount: number;
  slots: AlignedSlot[];
}

const MIN_PAUSE_SEC = 0.25;

function chunkTranscript(
  t: Transcript,
  slotCount: number,
): { start: number; end: number; text: string }[] {
  if (slotCount <= 0 || t.words.length === 0) return [];
  if (slotCount === 1) {
    const start = t.words[0]!.start;
    const end = t.words[t.words.length - 1]!.end;
    return [{ start, end, text: t.words.map((w) => w.text).join(" ") }];
  }
  // Score every inter-word gap by size; pick the (slotCount-1) biggest.
  const gaps: { afterIdx: number; size: number }[] = [];
  for (let i = 1; i < t.words.length; i++) {
    const size = t.words[i]!.start - t.words[i - 1]!.end;
    if (size > 0) gaps.push({ afterIdx: i - 1, size });
  }
  gaps.sort((a, b) => b.size - a.size);
  const want = Math.min(slotCount - 1, gaps.length);
  const cuts = gaps
    .slice(0, want)
    .map((g) => g.afterIdx)
    .sort((a, b) => a - b);
  // Convert cuts to chunk boundaries (word indices).
  const bounds = [0, ...cuts.map((c) => c + 1), t.words.length];
  const chunks: { start: number; end: number; text: string }[] = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const lo = bounds[i]!;
    const hi = bounds[i + 1]! - 1;
    const startW = t.words[lo]!;
    const endW = t.words[hi]!;
    chunks.push({
      start: startW.start,
      end: endW.end,
      text: t.words
        .slice(lo, hi + 1)
        .map((w) => w.text)
        .join(" "),
    });
  }
  // If we got fewer chunks than slots (very short transcript), pad by
  // splitting the last chunk evenly. This keeps slot count == beat count.
  while (chunks.length < slotCount) {
    const tail = chunks.pop();
    if (!tail) break;
    const span = tail.end - tail.start;
    if (span <= 0) {
      chunks.push(tail, { start: tail.end, end: tail.end, text: "" });
      continue;
    }
    const half = tail.start + span / 2;
    chunks.push(
      { start: tail.start, end: half, text: tail.text },
      { start: half, end: tail.end, text: "" },
    );
  }
  return chunks;
}

function countDetectedGaps(t: Transcript): number {
  let n = 0;
  for (let i = 1; i < t.words.length; i++) {
    const gap = t.words[i]!.start - t.words[i - 1]!.end;
    if (gap >= MIN_PAUSE_SEC) n++;
  }
  return n;
}

// ---------------------------------------------------------------------------
// Storyboard
// ---------------------------------------------------------------------------

export async function alignStoryboard(slug: string): Promise<AlignmentReport> {
  const t = await readTranscript(slug);
  if (!t || t.words.length === 0) {
    throw new Error("transcript.json is missing or empty");
  }
  const sb = await readStoryboard(slug);
  if (!sb || sb.beats.length === 0) {
    throw new Error("STORYBOARD.md is missing or has no beats");
  }
  const chunks = chunkTranscript(t, sb.beats.length);
  const slots: AlignedSlot[] = sb.beats.map((b, i) => {
    const c = chunks[i];
    const start = c?.start ?? b.startSec ?? 0;
    const end = c?.end ?? b.endSec ?? start;
    return {
      index: b.index,
      title: b.title,
      oldStartSec: b.startSec,
      oldDurationSec: b.durationSec,
      newStartSec: round2(start),
      newDurationSec: round2(Math.max(0, end - start)),
      transcriptText: c?.text ?? "",
    };
  });
  return {
    totalDurationSec: round2(t.durationSec),
    detectedGaps: countDetectedGaps(t),
    slotCount: sb.beats.length,
    slots,
  };
}

export async function applyStoryboardTimings(
  slug: string,
  slots: AlignedSlot[],
): Promise<void> {
  const cwd = projectDir(slug);
  const sbPath = path.join(cwd, "STORYBOARD.md");
  const raw = await fsp.readFile(sbPath, "utf8").catch(() => "");
  if (!raw) throw new Error("STORYBOARD.md not found");
  const next = rewriteStoryboard(raw, slots);
  await fsp.writeFile(sbPath, next, "utf8");
}

/**
 * Rewrites `- start:` / `- duration:` lines per beat and the front-matter
 * `- total_duration:` line. Other lines (copy/visual/motion/pinned) are kept
 * verbatim — only the timing values change.
 */
function rewriteStoryboard(raw: string, slots: AlignedSlot[]): string {
  const lines = raw.split(/\r?\n/);
  const total = slots.reduce(
    (acc, s) => Math.max(acc, s.newStartSec + s.newDurationSec),
    0,
  );

  // Front-matter total_duration.
  let inBeat = false;
  let currentBeatIdx: number | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const beatHdr = line.match(/^##\s+Beat\s+(\d+)\s*:/i);
    if (beatHdr) {
      inBeat = true;
      currentBeatIdx = Number(beatHdr[1]);
      continue;
    }
    if (/^##\s/i.test(line)) {
      inBeat = false;
      currentBeatIdx = null;
      continue;
    }
    if (!inBeat) {
      const m = line.match(/^(\s*-\s*total_duration\s*:\s*)/i);
      if (m) {
        lines[i] = `${m[1]}${formatSec(total)}`;
      }
      continue;
    }
    if (currentBeatIdx === null) continue;
    const slot = slots.find((s) => s.index === currentBeatIdx);
    if (!slot) continue;
    const startMatch = line.match(/^(\s*-\s*start\s*:\s*)/i);
    if (startMatch) {
      lines[i] = `${startMatch[1]}${formatSec(slot.newStartSec)}`;
      continue;
    }
    const durMatch = line.match(/^(\s*-\s*duration\s*:\s*)/i);
    if (durMatch) {
      lines[i] = `${durMatch[1]}${formatSec(slot.newDurationSec)}`;
      continue;
    }
    const endMatch = line.match(/^(\s*-\s*end\s*:\s*)/i);
    if (endMatch) {
      lines[i] = `${endMatch[1]}${formatSec(slot.newStartSec + slot.newDurationSec)}`;
    }
  }
  // Preserve trailing newline.
  return lines.join("\n");
}

async function readStoryboard(slug: string): Promise<ParsedStoryboard | null> {
  const doc = await readDoc(slug, "storyboard").catch(() => null);
  if (!doc || !doc.exists || !doc.content.trim()) return null;
  return parseStoryboard(doc.content);
}

// ---------------------------------------------------------------------------
// Script
// ---------------------------------------------------------------------------

export interface ScriptSection {
  /** Heading text without the time range, e.g. "Hook". */
  title: string;
  /** Existing `(start–end s)` part if any. */
  oldRange: string | null;
  oldStartSec: number | null;
  oldEndSec: number | null;
  /** Line index of the heading in the original markdown. */
  lineIdx: number;
  rawHeading: string;
}

const SECTION_HDR_RE = /^##\s+(?!Notes\b)(.+?)\s*(?:\(\s*([\d.]+)\s*[–-]\s*([\d.]+)\s*s?\s*\))?\s*$/i;

function parseScriptSections(md: string): ScriptSection[] {
  const lines = md.split(/\r?\n/);
  const out: ScriptSection[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^##\s+Notes\b/i.test(line)) break;
    const m = line.match(SECTION_HDR_RE);
    if (!m) continue;
    const title = (m[1] ?? "").trim();
    if (!title) continue;
    const oldStart = m[2] ? Number(m[2]) : null;
    const oldEnd = m[3] ? Number(m[3]) : null;
    out.push({
      title,
      oldRange: m[2] && m[3] ? `${m[2]}–${m[3]}s` : null,
      oldStartSec: Number.isFinite(oldStart!) ? oldStart : null,
      oldEndSec: Number.isFinite(oldEnd!) ? oldEnd : null,
      lineIdx: i,
      rawHeading: line,
    });
  }
  return out;
}

export async function alignScript(slug: string): Promise<AlignmentReport> {
  const t = await readTranscript(slug);
  if (!t || t.words.length === 0) {
    throw new Error("transcript.json is missing or empty");
  }
  const doc = await readDoc(slug, "script").catch(() => null);
  if (!doc || !doc.exists) throw new Error("SCRIPT.md not found");
  const sections = parseScriptSections(doc.content);
  if (sections.length === 0) {
    throw new Error("SCRIPT.md has no time-ranged sections to re-time");
  }
  const chunks = chunkTranscript(t, sections.length);
  const slots: AlignedSlot[] = sections.map((sec, i) => {
    const c = chunks[i];
    const start = c?.start ?? sec.oldStartSec ?? 0;
    const end = c?.end ?? sec.oldEndSec ?? start;
    return {
      index: i + 1,
      title: sec.title,
      oldStartSec: sec.oldStartSec,
      oldDurationSec:
        sec.oldStartSec !== null && sec.oldEndSec !== null
          ? sec.oldEndSec - sec.oldStartSec
          : null,
      newStartSec: round2(start),
      newDurationSec: round2(Math.max(0, end - start)),
      transcriptText: c?.text ?? "",
    };
  });
  return {
    totalDurationSec: round2(t.durationSec),
    detectedGaps: countDetectedGaps(t),
    slotCount: sections.length,
    slots,
  };
}

export async function applyScriptTimings(
  slug: string,
  slots: AlignedSlot[],
): Promise<void> {
  const doc = await readDoc(slug, "script").catch(() => null);
  if (!doc || !doc.exists) throw new Error("SCRIPT.md not found");
  const sections = parseScriptSections(doc.content);
  if (sections.length === 0) throw new Error("no script sections found");
  const lines = doc.content.split(/\r?\n/);

  // Update the "Total target duration" preamble line if present.
  const total = slots.reduce(
    (acc, s) => Math.max(acc, s.newStartSec + s.newDurationSec),
    0,
  );
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i]!.match(/^(Total target duration:\s*)([\d.]+)\s*s?\s*$/i);
    if (m) {
      lines[i] = `${m[1]}${formatSec(total)}`;
      break;
    }
  }

  for (let i = 0; i < sections.length && i < slots.length; i++) {
    const sec = sections[i]!;
    const slot = slots[i]!;
    const start = formatSecPlain(slot.newStartSec);
    const end = formatSecPlain(slot.newStartSec + slot.newDurationSec);
    // Strip any existing (X–Ys) and append the fresh range.
    const cleaned = sec.rawHeading.replace(/\s*\([^)]*\)\s*$/, "").trimEnd();
    lines[sec.lineIdx] = `${cleaned} (${start}–${end}s)`;
  }
  await writeDoc(slug, "script", lines.join("\n"));
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function formatSec(n: number): string {
  // Match the existing storyboard convention: integer seconds where round,
  // one decimal otherwise.
  return Number.isInteger(n) ? `${n}s` : `${round2(n)}s`;
}

function formatSecPlain(n: number): string {
  return Number.isInteger(n) ? String(n) : String(round2(n));
}
