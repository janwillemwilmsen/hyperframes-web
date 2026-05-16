import { useEffect, useMemo, useState } from "react";
import {
  api,
  type DocSnapshot,
  type ParsedBeat,
  type ParsedStoryboard,
  type ProjectListItem,
} from "../lib/api";
import { MarkdownEditor } from "../components/MarkdownEditor";
import { BeatEditor } from "../components/BeatEditor";
import { BeatTimeline } from "../components/BeatTimeline";
import { ApplyTimingsPanel } from "../components/ApplyTimingsPanel";
import { usePipeline } from "../hooks/usePipeline";
import {
  recomputeTimings,
  serializeStoryboard,
  beatEquals,
} from "../lib/storyboard";
import { formatRelativeTime } from "../lib/format";

interface Props {
  slug: string;
  onArtifactsChanged: () => Promise<void> | void;
}

type ViewMode = "form" | "markdown";

export function Storyboard({ slug, onArtifactsChanged }: Props) {
  const [project, setProject] = useState<ProjectListItem | null>(null);
  const [docSnap, setDocSnap] = useState<DocSnapshot | null>(null);
  const [parsed, setParsed] = useState<ParsedStoryboard | null>(null);
  /** Original parsed structure as last loaded from disk — used as the dirty baseline. */
  const [original, setOriginal] = useState<ParsedStoryboard | null>(null);
  const [rawMd, setRawMd] = useState("");
  const [savedRawMd, setSavedRawMd] = useState("");
  const [view, setView] = useState<ViewMode>("form");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pipeline = usePipeline(slug);

  async function load() {
    setErr(null);
    try {
      const [{ project }, snap, parsedRes] = await Promise.all([
        api.steps(slug),
        api.readDoc(slug, "storyboard"),
        api.parsedStoryboard(slug),
      ]);
      setProject(project);
      setDocSnap(snap);
      setRawMd(snap.content);
      setSavedRawMd(snap.content);
      // Always run timings through the recomputer so the UI shows consistent
      // start/end fields even if the file's times had drifted.
      const recomputed = recomputeTimings(parsedRes.parsed);
      setParsed(recomputed);
      setOriginal(recomputed);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  useEffect(() => {
    void load();
  }, [slug]);

  // Live mirror partial Gemini output into the markdown view while OUR step streams.
  const ourStreaming =
    pipeline.state?.status === "running" && pipeline.state?.step === "storyboard";
  useEffect(() => {
    if (ourStreaming && pipeline.state) {
      setRawMd(pipeline.state.partial);
    }
  }, [ourStreaming, pipeline.state?.partial]);

  // Refresh from disk when this step finishes generating.
  useEffect(() => {
    if (
      pipeline.state?.step === "storyboard" &&
      pipeline.state.status === "done" &&
      !ourStreaming
    ) {
      void load();
      void onArtifactsChanged();
    }
  }, [pipeline.state?.step, pipeline.state?.status]);

  // ---- editing helpers --------------------------------------------------
  function updateBeat(idx: number, next: ParsedBeat) {
    if (!parsed) return;
    const copy = parsed.beats.slice();
    copy[idx] = next;
    setParsed(recomputeTimings({ ...parsed, beats: copy }));
  }

  function removePinnedAsset(idx: number, rel: string) {
    if (!parsed) return;
    const beat = parsed.beats[idx];
    if (!beat) return;
    updateBeat(idx, {
      ...beat,
      pinnedAssets: beat.pinnedAssets.filter((p) => p !== rel),
    });
  }

  function addPinnedAsset(idx: number, rel: string) {
    if (!parsed) return;
    const beat = parsed.beats[idx];
    if (!beat) return;
    if (beat.pinnedAssets.includes(rel)) return;
    updateBeat(idx, {
      ...beat,
      pinnedAssets: [...beat.pinnedAssets, rel],
    });
  }

  function resetBeat(idx: number) {
    if (!parsed || !original) return;
    const orig = original.beats[idx];
    if (!orig) return;
    const copy = parsed.beats.slice();
    copy[idx] = { ...orig };
    setParsed(recomputeTimings({ ...parsed, beats: copy }));
  }

  async function saveAllBeats() {
    if (!parsed) return;
    setBusy(true);
    setErr(null);
    try {
      const md = serializeStoryboard(parsed);
      const next = await api.writeDoc(slug, "storyboard", md);
      setDocSnap(next);
      setRawMd(next.content);
      setSavedRawMd(next.content);
      const reparsed = await api.parsedStoryboard(slug);
      const recomputed = recomputeTimings(reparsed.parsed);
      setParsed(recomputed);
      setOriginal(recomputed);
      await onArtifactsChanged();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function saveRawMarkdown() {
    setBusy(true);
    setErr(null);
    try {
      const next = await api.writeDoc(slug, "storyboard", rawMd);
      setDocSnap(next);
      setSavedRawMd(next.content);
      const reparsed = await api.parsedStoryboard(slug);
      const recomputed = recomputeTimings(reparsed.parsed);
      setParsed(recomputed);
      setOriginal(recomputed);
      await onArtifactsChanged();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function generate() {
    setErr(null);
    try {
      await pipeline.run("storyboard");
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  // ---- derived state ----------------------------------------------------
  const dirtyMarkdown = view === "markdown" && rawMd !== savedRawMd;
  const dirtyForm = useMemo(() => {
    if (!parsed || !original) return false;
    if (parsed.beats.length !== original.beats.length) return true;
    return parsed.beats.some((b, i) => {
      const o = original.beats[i];
      return !o || !beatEquals(b, o);
    });
  }, [parsed, original]);
  const anyDirty = dirtyForm || dirtyMarkdown;
  const stepDone = !!docSnap?.exists && (docSnap.size ?? 0) > 0;
  const generating =
    pipeline.state?.status === "running" && pipeline.state.step === "storyboard";
  const otherStreaming =
    pipeline.state?.status === "running" && pipeline.state.step !== "storyboard";
  const hasGemini = pipeline.state?.geminiConfigured ?? false;

  return (
    <div className="flex h-full flex-col p-6">
      {/* ---- top header ------------------------------------------------- */}
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-ink-700 pb-3">
        <div className="min-w-0">
          <div className="text-[10px] uppercase tracking-[0.18em] text-zinc-500">
            Step 5 of 8 ·{" "}
            {stepDone ? (
              <span className="text-emerald-400">Generated</span>
            ) : (
              <span className="text-zinc-400">Pending</span>
            )}
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Storyboard</h1>
          <p className="mt-1 text-sm text-zinc-400">
            Beat-by-beat creative direction with an asset audit.
          </p>
          <div className="mt-1 text-[11px] text-zinc-500">
            {docSnap?.mtime
              ? `Last saved ${formatRelativeTime(docSnap.mtime)}`
              : "Not saved yet"}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={generate}
            disabled={!hasGemini || generating || otherStreaming || anyDirty}
            title={
              !hasGemini
                ? "Set GEMINI_API_KEY in .env"
                : anyDirty
                  ? "Save your unsaved edits first"
                  : "Run storyboard generation only (no cascade)."
            }
            className="rounded-md border border-ink-600 px-3 py-1.5 text-sm text-zinc-200 hover:bg-ink-700 disabled:opacity-40"
          >
            Run all from here
          </button>

          <div className="flex rounded-md border border-ink-600 bg-ink-800 p-0.5 text-xs">
            {(["form", "markdown"] as ViewMode[]).map((v) => (
              <button
                key={v}
                onClick={() => setView(v)}
                className={`rounded px-2.5 py-1 ${
                  view === v
                    ? "bg-ink-700 text-zinc-100"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {v === "form" ? "Form" : "Markdown"}
              </button>
            ))}
          </div>

          {generating ? (
            <button
              onClick={() => pipeline.cancel()}
              className="rounded-md border border-ink-600 px-3 py-1.5 text-sm text-zinc-300 hover:border-err/40 hover:text-red-300"
            >
              Cancel
            </button>
          ) : (
            <button
              type="button"
              onClick={generate}
              disabled={!hasGemini || otherStreaming || anyDirty}
              className="rounded-md bg-accent-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-400 disabled:opacity-40"
            >
              Generate this step
            </button>
          )}
        </div>
      </header>

      {/* ---- banners --------------------------------------------------- */}
      {err && (
        <div className="mt-3 rounded-md border border-err/30 bg-err/10 p-3 text-xs text-red-300">
          {err}
        </div>
      )}
      {generating && (
        <div className="mt-3 rounded-md border border-accent-500/30 bg-accent-500/10 p-3 text-xs text-accent-400">
          Streaming from Gemini… {pipeline.state?.partial.length ?? 0} chars
        </div>
      )}
      {otherStreaming && (
        <div className="mt-3 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          Another step is currently generating ({pipeline.state?.step}).
        </div>
      )}

      {/* ---- main grid: editor (centre) + timeline (right) ------------- */}
      <div className="mt-4 grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <main className="flex min-w-0 flex-col gap-4 overflow-auto">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="truncate text-lg font-medium text-zinc-100">
              {project?.displayName ?? slug}
            </h2>
            <p className="text-[11px] text-zinc-500">
              Editing one beat saves and re-emits{" "}
              <code className="text-zinc-400">STORYBOARD.md</code> with the new
              timings — re-run the Composition step to refresh the HTML.
            </p>
          </div>

          {view === "form" ? (
            !parsed ? (
              <p className="rounded-md border border-dashed border-ink-600 p-6 text-center text-sm text-zinc-500">
                Loading storyboard…
              </p>
            ) : parsed.beats.length === 0 ? (
              <p className="rounded-md border border-dashed border-ink-600 p-6 text-center text-sm text-zinc-500">
                No beats yet. Click <strong>Generate this step</strong> if SCRIPT.md
                is ready, or switch to Markdown view to write one by hand.
              </p>
            ) : (
              <div className="space-y-3">
                {parsed.beats.map((beat, idx) => (
                  <BeatEditor
                    key={idx}
                    slug={slug}
                    beat={beat}
                    original={original?.beats[idx] ?? null}
                    sourceUrl={project?.sourceUrl ?? null}
                    onChange={(next) => updateBeat(idx, next)}
                    onSave={saveAllBeats}
                    onReset={() => resetBeat(idx)}
                    onAddPinnedAsset={(rel) => addPinnedAsset(idx, rel)}
                    onRemovePinnedAsset={(rel) => removePinnedAsset(idx, rel)}
                    busy={busy || generating}
                  />
                ))}
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setParsed(original)}
                    disabled={!dirtyForm || busy}
                    className="rounded border border-ink-600 px-3 py-1.5 text-xs text-zinc-300 hover:bg-ink-700 disabled:opacity-30"
                  >
                    Reset all
                  </button>
                  <button
                    type="button"
                    onClick={saveAllBeats}
                    disabled={!dirtyForm || busy}
                    className="rounded bg-accent-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-400 disabled:opacity-40"
                  >
                    {busy ? "Saving…" : dirtyForm ? "Save all beats" : "All saved"}
                  </button>
                </div>
              </div>
            )
          ) : (
            <div className="space-y-2">
              <MarkdownEditor
                value={rawMd}
                onChange={(v) => {
                  if (!ourStreaming) setRawMd(v);
                }}
                readOnly={ourStreaming}
                rows={28}
                onSave={saveRawMarkdown}
              />
              <div className="flex justify-end gap-2">
                <button
                  onClick={() => setRawMd(savedRawMd)}
                  disabled={!dirtyMarkdown || busy}
                  className="rounded border border-ink-600 px-3 py-1.5 text-xs text-zinc-300 hover:bg-ink-700 disabled:opacity-30"
                >
                  Reset
                </button>
                <button
                  onClick={saveRawMarkdown}
                  disabled={!dirtyMarkdown || busy}
                  className="rounded bg-accent-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-400 disabled:opacity-40"
                >
                  {busy ? "Saving…" : dirtyMarkdown ? "Save markdown" : "Saved"}
                </button>
              </div>
            </div>
          )}
        </main>

        <aside className="space-y-3 overflow-auto">
          <div className="rounded-lg border border-ink-700 bg-ink-800 p-3">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">
              Beat timeline
            </div>
            <div className="mt-2">
              {parsed ? (
                <BeatTimeline storyboard={parsed} />
              ) : (
                <p className="text-xs text-zinc-500">No beats yet.</p>
              )}
            </div>
          </div>
        </aside>
      </div>

      <div className="mt-4">
        <ApplyTimingsPanel slug={slug} target="storyboard" onApplied={load} />
      </div>
    </div>
  );
}
