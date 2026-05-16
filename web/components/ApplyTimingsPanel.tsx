import { useEffect, useState } from "react";
import {
  api,
  type AlignTarget,
  type AlignedSlot,
  type AlignmentReport,
} from "../lib/api";

interface Props {
  slug: string;
  target: AlignTarget;
  /** Called after a successful apply so the parent can reload the doc. */
  onApplied?: () => void | Promise<void>;
}

/**
 * Re-times either STORYBOARD.md beats or SCRIPT.md sections from
 * transcript.json. Shows a preview table (old → new) before writing.
 */
export function ApplyTimingsPanel({ slug, target, onApplied }: Props) {
  const [hasTranscript, setHasTranscript] = useState<boolean | null>(null);
  const [report, setReport] = useState<AlignmentReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    setReport(null);
    setDone(false);
    api
      .readTranscript(slug)
      .then((r) => setHasTranscript(r.exists))
      .catch(() => setHasTranscript(false));
  }, [slug]);

  async function preview() {
    setErr(null);
    setReport(null);
    setDone(false);
    setLoading(true);
    try {
      const { report } = await api.alignTranscript(slug, target);
      setReport(report);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function apply() {
    if (!report) return;
    setErr(null);
    setApplying(true);
    try {
      const r = await api.applyTranscriptTimings(slug, target, report.slots);
      if ("ok" in r && !r.ok) throw new Error(r.error);
      setDone(true);
      if (onApplied) await onApplied();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setApplying(false);
    }
  }

  if (hasTranscript === null) return null;
  if (!hasTranscript) {
    return (
      <section className="rounded-lg border border-dashed border-ink-700 bg-ink-800/40 p-4 text-xs text-zinc-500">
        No <code className="text-zinc-400">transcript.json</code> yet — run
        Transcribe on the Narration step to generate one, then come back to
        re-time the {target} from the actual voiceover.
      </section>
    );
  }

  return (
    <section className="rounded-lg border border-ink-700 bg-ink-800 p-4">
      <div className="mb-2 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-medium text-zinc-100">
            Re-time from transcript
          </h3>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            Aligns each {target === "storyboard" ? "beat" : "script section"}{" "}
            to a chunk of the actual narration by detecting natural pauses.
            Preview first, then apply — this rewrites{" "}
            <code>{target === "storyboard" ? "STORYBOARD.md" : "SCRIPT.md"}</code>.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={preview}
            disabled={loading || applying}
            className="rounded-md border border-ink-600 px-3 py-1.5 text-xs text-zinc-200 hover:bg-ink-700 disabled:opacity-40"
          >
            {loading ? "Aligning…" : report ? "Re-preview" : "Preview"}
          </button>
          {report && (
            <button
              onClick={apply}
              disabled={applying}
              className="rounded-md bg-accent-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-400 disabled:opacity-40"
            >
              {applying ? "Applying…" : done ? "Applied ✓" : "Apply"}
            </button>
          )}
        </div>
      </div>

      {err && (
        <div className="mt-2 rounded-md border border-err/30 bg-err/10 p-3 text-xs text-red-300">
          {err}
        </div>
      )}

      {report && (
        <>
          <div className="mt-2 text-[11px] text-zinc-500">
            Transcript span:{" "}
            <span className="text-zinc-300">
              {report.totalDurationSec.toFixed(2)}s
            </span>{" "}
            · detected pauses ≥ 0.25s:{" "}
            <span className="text-zinc-300">{report.detectedGaps}</span> · slots:{" "}
            <span className="text-zinc-300">{report.slotCount}</span>
            {done && (
              <span className="ml-2 rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-emerald-300">
                Applied
              </span>
            )}
          </div>
          <div className="mt-3 overflow-auto rounded border border-ink-700">
            <table className="w-full text-left text-[12px]">
              <thead className="bg-ink-900 text-[10px] uppercase tracking-wider text-zinc-500">
                <tr>
                  <th className="px-2 py-1.5">#</th>
                  <th className="px-2 py-1.5">Title</th>
                  <th className="px-2 py-1.5">Old</th>
                  <th className="px-2 py-1.5">New</th>
                  <th className="px-2 py-1.5">Δ</th>
                  <th className="px-2 py-1.5">Transcript chunk</th>
                </tr>
              </thead>
              <tbody>
                {report.slots.map((s) => (
                  <SlotRow key={s.index} slot={s} />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function SlotRow({ slot }: { slot: AlignedSlot }) {
  const oldStart = slot.oldStartSec;
  const oldDur = slot.oldDurationSec;
  const newDur = slot.newDurationSec;
  const delta =
    oldDur !== null && Number.isFinite(oldDur)
      ? Math.round((newDur - oldDur) * 100) / 100
      : null;
  const deltaCls =
    delta === null
      ? "text-zinc-500"
      : delta > 0.5
        ? "text-amber-300"
        : delta < -0.5
          ? "text-cyan-300"
          : "text-zinc-400";
  return (
    <tr className="border-t border-ink-700">
      <td className="px-2 py-1.5 text-zinc-500">{slot.index}</td>
      <td className="px-2 py-1.5 text-zinc-200">{slot.title}</td>
      <td className="px-2 py-1.5 font-mono text-[11px] text-zinc-500">
        {oldStart !== null && oldDur !== null
          ? `${oldStart}s · ${oldDur}s`
          : "—"}
      </td>
      <td className="px-2 py-1.5 font-mono text-[11px] text-emerald-300">
        {slot.newStartSec}s · {slot.newDurationSec}s
      </td>
      <td className={`px-2 py-1.5 font-mono text-[11px] ${deltaCls}`}>
        {delta === null ? "—" : `${delta > 0 ? "+" : ""}${delta}s`}
      </td>
      <td className="px-2 py-1.5 text-[11px] italic text-zinc-400">
        {slot.transcriptText || "—"}
      </td>
    </tr>
  );
}
