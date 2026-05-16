/**
 * Lightweight parser for the storyboard format defined in prompts/storyboard.md.
 * Tolerant: missing sections produce empty strings; unknown front-matter is
 * preserved verbatim in `raw`.
 */

export interface ParsedBeat {
  index: number; // 1-based
  title: string;
  startSec: number | null;
  durationSec: number | null;
  endSec: number | null;
  transitionOut: string;
  copy: string;
  visual: string;
  motion: string;
  pinnedAssets: string[];
}

export interface ParsedStoryboard {
  totalDurationSec: number | null;
  totalBeats: number | null;
  beats: ParsedBeat[];
  /** Lines BEFORE the first `## Beat …` heading, including front-matter. */
  preamble: string;
}

function parseTimeSec(input: string): number | null {
  const m = input.trim().match(/^(\d+(?:\.\d+)?)\s*s?$/i);
  return m ? Number(m[1]) : null;
}

function extractListMeta(line: string): { key: string; value: string } | null {
  const m = line.match(/^\s*-\s*([a-z_]+)\s*:\s*(.*)$/i);
  return m ? { key: m[1]!.toLowerCase(), value: m[2]!.trim() } : null;
}

export function parseStoryboard(md: string): ParsedStoryboard {
  const lines = md.split(/\r?\n/);
  const out: ParsedStoryboard = {
    totalDurationSec: null,
    totalBeats: null,
    beats: [],
    preamble: "",
  };

  // 1) Walk preamble, collect total_*.
  let i = 0;
  const preambleLines: string[] = [];
  for (; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^##\s+Beat\b/i.test(line)) break;
    preambleLines.push(line);
    const meta = extractListMeta(line);
    if (meta) {
      if (meta.key === "total_duration") {
        out.totalDurationSec = parseTimeSec(meta.value);
      } else if (meta.key === "total_beats") {
        out.totalBeats = Number(meta.value.replace(/[^0-9]/g, "")) || null;
      }
    }
  }
  out.preamble = preambleLines.join("\n");

  // 2) Walk each beat block.
  while (i < lines.length) {
    const headerMatch = lines[i]!.match(/^##\s+Beat\s+(\d+)\s*:\s*(.*)\s*$/i);
    if (!headerMatch) {
      i++;
      continue;
    }
    const beat: ParsedBeat = {
      index: Number(headerMatch[1]),
      title: headerMatch[2]!.trim(),
      startSec: null,
      durationSec: null,
      endSec: null,
      transitionOut: "",
      copy: "",
      visual: "",
      motion: "",
      pinnedAssets: [],
    };
    i++;

    // Front-matter lines for this beat (until first ### or next ##)
    while (i < lines.length) {
      const line = lines[i]!;
      if (/^##\s/i.test(line)) break;
      if (/^###\s/i.test(line)) break;
      const meta = extractListMeta(line);
      if (meta) {
        if (meta.key === "start") beat.startSec = parseTimeSec(meta.value);
        else if (meta.key === "duration")
          beat.durationSec = parseTimeSec(meta.value);
        else if (meta.key === "end") beat.endSec = parseTimeSec(meta.value);
        else if (meta.key === "transition_out") beat.transitionOut = meta.value;
      }
      i++;
    }

    // Subsections — keep collecting until next ## or end.
    let currentSub: "copy" | "visual" | "motion" | "pinned" | null = null;
    const buf: { copy: string[]; visual: string[]; motion: string[] } = {
      copy: [],
      visual: [],
      motion: [],
    };
    while (i < lines.length && !/^##\s/i.test(lines[i]!)) {
      const sub = lines[i]!.match(/^###\s+(.*?)\s*$/i);
      if (sub) {
        const name = sub[1]!.toLowerCase();
        if (name.startsWith("copy")) currentSub = "copy";
        else if (name.startsWith("visual")) currentSub = "visual";
        else if (name.startsWith("motion")) currentSub = "motion";
        else if (name.startsWith("pinned")) currentSub = "pinned";
        else currentSub = null;
        i++;
        continue;
      }
      const line = lines[i]!;
      if (currentSub === "pinned") {
        // Bullet item: "- <path>" optionally followed by " — purpose" or " - purpose".
        const bullet = line.match(/^\s*-\s+(.+?)\s*$/);
        if (bullet) {
          const rest = bullet[1]!;
          // Strip trailing " — purpose" or " - purpose" if present.
          const path = rest.split(/\s+(?:—|--?)\s+/)[0]!.trim();
          if (path) beat.pinnedAssets.push(path);
        }
      } else if (currentSub) {
        buf[currentSub].push(line);
      }
      i++;
    }
    beat.copy = buf.copy.join("\n").trim();
    beat.visual = buf.visual.join("\n").trim();
    beat.motion = buf.motion.join("\n").trim();

    // Compute end if we have start + duration.
    if (
      beat.endSec === null &&
      beat.startSec !== null &&
      beat.durationSec !== null
    ) {
      beat.endSec = beat.startSec + beat.durationSec;
    }

    out.beats.push(beat);
  }

  if (out.totalBeats === null && out.beats.length > 0) {
    out.totalBeats = out.beats.length;
  }
  if (out.totalDurationSec === null && out.beats.length > 0) {
    const last = out.beats[out.beats.length - 1]!;
    if (last.endSec !== null) out.totalDurationSec = last.endSec;
  }

  return out;
}
