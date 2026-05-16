import type { ParsedBeat, ParsedStoryboard } from "./api";

/** Format seconds with a single decimal where useful, no trailing `.0`. */
function fmtSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0s";
  if (Number.isInteger(sec)) return `${sec}s`;
  return `${Number(sec.toFixed(2))}s`;
}

/**
 * Recompute every beat's start/end from durations, cascading from the first.
 * Returns a NEW ParsedStoryboard so React re-renders.
 */
export function recomputeTimings(input: ParsedStoryboard): ParsedStoryboard {
  let cursor = 0;
  const beats: ParsedBeat[] = input.beats.map((b, i) => {
    const startSec = cursor;
    const durationSec =
      b.durationSec !== null && b.durationSec >= 0 ? b.durationSec : 0;
    const endSec = startSec + durationSec;
    cursor = endSec;
    return {
      ...b,
      index: i + 1,
      startSec,
      durationSec,
      endSec,
    };
  });
  return {
    ...input,
    beats,
    totalDurationSec: cursor,
    totalBeats: beats.length,
  };
}

/**
 * Serialize a parsed storyboard back to the canonical markdown format that
 * `prompts/storyboard.md` documents and `storyboardParser` reads.
 */
export function serializeStoryboard(parsed: ParsedStoryboard): string {
  const out: string[] = [];
  out.push("# Storyboard", "");
  out.push(`- total_duration: ${fmtSec(parsed.totalDurationSec ?? 0)}`);
  out.push(`- total_beats: ${parsed.totalBeats ?? parsed.beats.length}`);
  out.push("");

  for (const beat of parsed.beats) {
    out.push(`## Beat ${beat.index}: ${beat.title || "Untitled"}`);
    if (beat.startSec !== null) out.push(`- start: ${fmtSec(beat.startSec)}`);
    if (beat.durationSec !== null) out.push(`- duration: ${fmtSec(beat.durationSec)}`);
    if (beat.transitionOut.trim()) out.push(`- transition_out: ${beat.transitionOut.trim()}`);
    out.push("");

    if (beat.copy.trim()) {
      out.push("### Copy");
      out.push(beat.copy.trim(), "");
    }
    if (beat.visual.trim()) {
      out.push("### Visual");
      out.push(beat.visual.trim(), "");
    }
    if (beat.motion.trim()) {
      out.push("### Motion");
      out.push(beat.motion.trim(), "");
    }
    if (beat.pinnedAssets.length > 0) {
      out.push("### Pinned assets");
      for (const a of beat.pinnedAssets) out.push(`- ${a}`);
      out.push("");
    }
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

/**
 * Per-beat dirty check against an original snapshot.
 */
export function beatEquals(a: ParsedBeat, b: ParsedBeat): boolean {
  return (
    a.title === b.title &&
    a.durationSec === b.durationSec &&
    a.transitionOut === b.transitionOut &&
    a.copy === b.copy &&
    a.visual === b.visual &&
    a.motion === b.motion &&
    a.pinnedAssets.length === b.pinnedAssets.length &&
    a.pinnedAssets.every((p, i) => p === b.pinnedAssets[i])
  );
}

export function newBeat(index: number): ParsedBeat {
  return {
    index,
    title: "",
    startSec: 0,
    durationSec: 0,
    endSec: 0,
    transitionOut: "",
    copy: "",
    visual: "",
    motion: "",
    pinnedAssets: [],
  };
}
