import { useEffect, useMemo, useState } from "react";
import {
  api,
  type DocKey,
  type DocSnapshot,
  type PipelineStep,
} from "../lib/api";
import { MarkdownEditor } from "../components/MarkdownEditor";
import { StepHeader } from "../components/StepHeader";
import { usePipeline } from "../hooks/usePipeline";

interface Props {
  slug: string;
  stepNumber: number;
  doc: DocKey & PipelineStep; // 'design' | 'script' | 'storyboard'
  title: string;
  subtitle: string;
  onArtifactsChanged: () => Promise<void> | void;
  /** Optional extra panel rendered to the right of the editor (used by Storyboard). */
  rightPanel?: (snap: DocSnapshot | null) => React.ReactNode;
}

export function GeneratedDoc({
  slug,
  stepNumber,
  doc,
  title,
  subtitle,
  onArtifactsChanged,
  rightPanel,
}: Props) {
  const [snap, setSnap] = useState<DocSnapshot | null>(null);
  const [content, setContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pipeline = usePipeline(slug);

  // Load doc on mount.
  useEffect(() => {
    setErr(null);
    setSnap(null);
    api
      .readDoc(slug, doc)
      .then((s) => {
        setSnap(s);
        setContent(s.content);
        setSavedContent(s.content);
      })
      .catch((e) => setErr((e as Error).message));
  }, [slug, doc]);

  // While THIS step streams, mirror the partial output into the editor (read-only).
  const ourStreaming =
    pipeline.state?.status === "running" && pipeline.state?.step === doc;
  useEffect(() => {
    if (ourStreaming && pipeline.state) {
      setContent(pipeline.state.partial);
    }
  }, [ourStreaming, pipeline.state?.partial]);

  // When the run finishes successfully, refresh from disk.
  useEffect(() => {
    if (
      pipeline.state?.step === doc &&
      pipeline.state.status === "done" &&
      !ourStreaming
    ) {
      api.readDoc(slug, doc).then((s) => {
        setSnap(s);
        setContent(s.content);
        setSavedContent(s.content);
        void onArtifactsChanged();
      });
    }
  }, [pipeline.state?.status, pipeline.state?.step, slug, doc]);

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const next = await api.writeDoc(slug, doc, content);
      setSnap(next);
      setSavedContent(next.content);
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
      await pipeline.run(doc);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const dirty = content !== savedContent;
  const otherStreaming =
    pipeline.state?.status === "running" && pipeline.state.step !== doc;
  const hasGemini = pipeline.state?.geminiConfigured ?? false;
  const partialLen = pipeline.state?.partial?.length ?? 0;

  const errorBanner = useMemo(() => {
    if (err) return err;
    if (
      pipeline.state?.step === doc &&
      pipeline.state.status === "error" &&
      pipeline.state.error
    ) {
      return pipeline.state.error;
    }
    return null;
  }, [err, pipeline.state?.error, pipeline.state?.status, pipeline.state?.step, doc]);

  return (
    <div className="mx-auto max-w-6xl p-8">
      <StepHeader
        stepNumber={stepNumber}
        title={title}
        subtitle={subtitle}
        done={!!snap?.exists && snap.size > 0}
        actions={
          <>
            <button
              onClick={save}
              disabled={busy || !dirty || ourStreaming}
              className="rounded-md border border-ink-600 px-3 py-1.5 text-sm text-zinc-200 hover:bg-ink-700 disabled:opacity-40"
            >
              {busy ? "Saving…" : dirty ? "Save" : "Saved"}
            </button>
            {ourStreaming ? (
              <button
                onClick={() => pipeline.cancel()}
                className="rounded-md border border-ink-600 px-3 py-1.5 text-sm text-zinc-300 hover:border-err/40 hover:text-red-300"
              >
                Cancel
              </button>
            ) : (
              <button
                onClick={generate}
                disabled={!hasGemini || otherStreaming || dirty}
                title={
                  !hasGemini
                    ? "Set GEMINI_API_KEY in .env"
                    : dirty
                      ? "Save your unsaved edits first"
                      : otherStreaming
                        ? "Another step is already generating"
                        : "Generate this step with Gemini"
                }
                className="rounded-md bg-accent-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-400 disabled:opacity-40"
              >
                Generate {snap?.exists ? "again" : "this step"}
              </button>
            )}
          </>
        }
      />

      <div className="mt-4 space-y-3">
        {!hasGemini && (
          <Banner tone="warn">
            <code>GEMINI_API_KEY</code> is not set. Editing works; generation is
            disabled until it is.
          </Banner>
        )}
        {otherStreaming && (
          <Banner tone="info">
            Generating {pipeline.state?.step}… ({partialLen} chars streamed)
          </Banner>
        )}
        {ourStreaming && (
          <Banner tone="info">
            Streaming from Gemini… ({partialLen} chars). The editor mirrors the
            partial output. Cancel to discard.
          </Banner>
        )}
        {errorBanner && <Banner tone="error">{errorBanner}</Banner>}
      </div>

      <div className={`mt-4 grid gap-4 ${rightPanel ? "lg:grid-cols-[minmax(0,1fr)_22rem]" : "grid-cols-1"}`}>
        <div>
          <MarkdownEditor
            value={content}
            onChange={(v) => {
              if (!ourStreaming) setContent(v);
            }}
            readOnly={ourStreaming}
            rows={28}
            onSave={save}
          />
          <p className="mt-2 text-[11px] text-zinc-500">
            {snap?.exists
              ? `Last saved ${new Date(snap.mtime ?? "").toLocaleString()} · ${snap.size} bytes`
              : "Not saved yet"}
          </p>
        </div>
        {rightPanel && <aside>{rightPanel(snap)}</aside>}
      </div>
    </div>
  );
}

function Banner({
  tone,
  children,
}: {
  tone: "info" | "warn" | "error";
  children: React.ReactNode;
}) {
  const cls =
    tone === "error"
      ? "border-err/30 bg-err/10 text-red-300"
      : tone === "warn"
        ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
        : "border-accent-500/30 bg-accent-500/10 text-accent-400";
  return (
    <div className={`rounded-md border p-3 text-xs ${cls}`}>{children}</div>
  );
}
