import type { ParsedBeat, ParsedStoryboard } from "../lib/api";

const BEAT_COLORS = [
  "bg-sky-500/70",
  "bg-emerald-500/70",
  "bg-amber-500/70",
  "bg-violet-500/70",
  "bg-rose-500/70",
  "bg-teal-500/70",
  "bg-fuchsia-500/70",
  "bg-orange-500/70",
];

export function BeatTimeline({
  storyboard,
  onSelect,
  selectedIndex,
}: {
  storyboard: ParsedStoryboard;
  onSelect?: (beat: ParsedBeat) => void;
  selectedIndex?: number;
}) {
  const total = storyboard.totalDurationSec ?? 0;
  const beats = storyboard.beats;

  if (beats.length === 0) {
    return (
      <p className="text-xs text-zinc-500">
        No beats parsed yet. Generate the storyboard or edit the markdown.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between text-[10px] uppercase tracking-wider text-zinc-500">
        <span>Total duration</span>
        <span className="text-emerald-300">
          {fmt(beats.reduce((acc, b) => acc + (b.durationSec ?? 0), 0))} /{" "}
          {fmt(total)}
        </span>
      </div>

      <div className="space-y-1.5">
        {beats.map((beat, idx) => {
          const widthPct =
            total > 0 && beat.durationSec
              ? Math.max(2, (beat.durationSec / total) * 100)
              : 100 / beats.length;
          const colour = BEAT_COLORS[idx % BEAT_COLORS.length];
          const selected = selectedIndex === beat.index;
          return (
            <button
              key={beat.index}
              onClick={() => onSelect?.(beat)}
              className={`group block w-full text-left ${
                selected ? "ring-2 ring-accent-500/60 ring-offset-1 ring-offset-ink-900" : ""
              }`}
              title={beat.title}
            >
              <div className="flex items-center gap-2">
                <span className="w-4 shrink-0 text-right text-[10px] text-zinc-500">
                  {beat.index}
                </span>
                <div className="relative h-6 flex-1 overflow-hidden rounded-md bg-ink-700/40">
                  <div
                    className={`absolute inset-y-0 left-0 ${colour} flex items-center px-2 text-[11px] font-medium text-zinc-900`}
                    style={{ width: `${widthPct}%` }}
                  >
                    <span className="truncate">{beat.title}</span>
                  </div>
                </div>
                <span className="w-12 shrink-0 text-right font-mono text-[10px] text-zinc-400">
                  {fmt(beat.durationSec ?? 0)}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      <ol className="mt-4 space-y-1.5 text-xs text-zinc-300">
        {beats.map((beat) => (
          <li key={beat.index} className="flex items-baseline gap-3">
            <span className="w-4 shrink-0 text-right text-zinc-500">
              {beat.index}
            </span>
            <span className="flex-1 truncate">{beat.title}</span>
            <span className="font-mono text-[10px] text-zinc-500">
              {beat.startSec !== null ? fmt(beat.startSec) : "?"} →{" "}
              {beat.endSec !== null ? fmt(beat.endSec) : "?"}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec === 0) return "0s";
  if (sec < 1) return `${(sec * 1000).toFixed(0)}ms`;
  if (Number.isInteger(sec)) return `${sec}s`;
  return `${sec.toFixed(1)}s`;
}
