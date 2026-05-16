import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, type DocSnapshot } from "../lib/api";
import { MarkdownEditor } from "../components/MarkdownEditor";
import { StepHeader } from "../components/StepHeader";
import { usePipeline } from "../hooks/usePipeline";

const PLACEHOLDER = `# Brief

- **Goal**: …
- **Audience**: …
- **Duration**: 25s
- **Tone**: …
- **Format**: 16:9
- **Constraints**: …
`;

export function Brief({
  slug,
  onArtifactsChanged,
}: {
  slug: string;
  onArtifactsChanged: () => Promise<void> | void;
}) {
  const [snap, setSnap] = useState<DocSnapshot | null>(null);
  const [content, setContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pipeline = usePipeline(slug);
  const navigate = useNavigate();

  useEffect(() => {
    setErr(null);
    api
      .readDoc(slug, "brief")
      .then((s) => {
        setSnap(s);
        const initial = s.content || PLACEHOLDER;
        setContent(initial);
        setSavedContent(s.content);
      })
      .catch((e) => setErr((e as Error).message));
  }, [slug]);

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const next = await api.writeDoc(slug, "brief", content);
      setSnap(next);
      setSavedContent(next.content);
      setSavedAt(Date.now());
      await onArtifactsChanged();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function saveAndGenerateDesign() {
    setBusy(true);
    setErr(null);
    try {
      await api.writeDoc(slug, "brief", content);
      setSavedContent(content);
      setSavedAt(Date.now());
      await onArtifactsChanged();
      await pipeline.run("design");
      navigate(`/p/${encodeURIComponent(slug)}/design`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const dirty = content !== savedContent;
  const generating = pipeline.state?.status === "running";
  const hasGemini = pipeline.state?.geminiConfigured ?? false;

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-8">
      <StepHeader
        stepNumber={2}
        title="Brief"
        subtitle="The brief is the only step you write. Everything downstream consults this verbatim."
        done={!!snap?.exists && snap.size > 0}
        doneLabel="Saved"
        actions={
          <>
            <button
              onClick={save}
              disabled={busy || !dirty}
              className="rounded-md border border-ink-600 px-3 py-1.5 text-sm text-zinc-200 hover:bg-ink-700 disabled:opacity-40"
            >
              {busy ? "Saving…" : dirty ? "Save" : "Saved"}
            </button>
            <button
              onClick={saveAndGenerateDesign}
              disabled={busy || generating || !hasGemini || !content.trim()}
              title={
                hasGemini
                  ? "Save then generate DESIGN.md"
                  : "Set GEMINI_API_KEY in .env first"
              }
              className="rounded-md bg-accent-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-400 disabled:opacity-40"
            >
              Save → Design →
            </button>
          </>
        }
      />

      {!hasGemini && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          <code className="text-amber-300">GEMINI_API_KEY</code> is not set. The
          brief saves fine, but Design / Script / Storyboard generation needs
          it. Add it to <code className="text-amber-300">.env</code> and
          restart.
        </div>
      )}

      {err && (
        <div className="rounded-md border border-err/30 bg-err/10 p-3 text-xs text-red-300">
          {err}
        </div>
      )}

      <MarkdownEditor
        value={content}
        onChange={setContent}
        rows={20}
        onSave={save}
      />

      <p className="text-[11px] text-zinc-500">
        Saved {snap?.mtime ? new Date(snap.mtime).toLocaleString() : "—"}
        {savedAt && Date.now() - savedAt < 4000 && "  ·  just updated"}
      </p>
    </div>
  );
}
