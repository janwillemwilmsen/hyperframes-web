import { useEffect, useMemo, useRef, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { html as htmlLang } from "@codemirror/lang-html";
import {
  api,
  type CompositionFile,
  type CompositionContent,
  type LintFinding,
  type LintResult,
  type InspectIssue,
  type InspectResult,
  type PreviewState,
} from "../lib/api";
import { StepHeader } from "../components/StepHeader";
import { usePipeline } from "../hooks/usePipeline";
import { formatBytes, formatRelativeTime } from "../lib/format";

interface Props {
  slug: string;
  onArtifactsChanged: () => Promise<void> | void;
}

type RightTab = "preview" | "lint" | "inspect" | "fix";

export function Composition({ slug, onArtifactsChanged }: Props) {
  const [files, setFiles] = useState<CompositionFile[] | null>(null);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [doc, setDoc] = useState<CompositionContent | null>(null);
  const [content, setContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [busy, setBusy] = useState<"none" | "save" | "lint" | "inspect" | "delete">(
    "none",
  );
  const [err, setErr] = useState<string | null>(null);
  const [lint, setLint] = useState<LintResult | null>(null);
  const [inspect, setInspect] = useState<InspectResult | null>(null);
  const [tab, setTab] = useState<RightTab>("preview");
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [fixInstruction, setFixInstruction] = useState("");
  const pipeline = usePipeline(slug);

  async function loadFiles(preferPath?: string) {
    setErr(null);
    try {
      const { files } = await api.listCompositions(slug);
      setFiles(files);
      if (files.length === 0) {
        setActivePath(null);
        setDoc(null);
        setContent("");
        setSavedContent("");
        return;
      }
      const next = preferPath && files.some((f) => f.path === preferPath)
        ? preferPath
        : (activePath && files.some((f) => f.path === activePath)
            ? activePath
            : files[0]!.path);
      if (next !== activePath) {
        await openFile(next);
      } else if (!doc) {
        await openFile(next);
      }
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function openFile(p: string) {
    try {
      const file = await api.readComposition(slug, p);
      setDoc(file);
      setContent(file.content);
      setSavedContent(file.content);
      setActivePath(p);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function refreshPreview() {
    try {
      setPreview(await api.previewStatus());
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    void loadFiles();
    void refreshPreview();
    const id = window.setInterval(refreshPreview, 5000);
    return () => window.clearInterval(id);
  }, [slug]);

  // While THIS step is streaming a generation/fix, mirror partial into the editor.
  const ourGenerating =
    pipeline.state?.status === "running" &&
    pipeline.state?.step === "composition" &&
    pipeline.state?.mode === "generate";
  const ourFixing =
    pipeline.state?.status === "running" &&
    pipeline.state?.step === "composition" &&
    pipeline.state?.mode === "fix" &&
    pipeline.state?.fixContext?.path === activePath;
  useEffect(() => {
    if ((ourGenerating || ourFixing) && pipeline.state) {
      setContent(pipeline.state.partial);
    }
  }, [ourGenerating, ourFixing, pipeline.state?.partial]);

  // After a finish, refresh files + reopen the affected path.
  useEffect(() => {
    if (
      pipeline.state?.step === "composition" &&
      pipeline.state.status === "done"
    ) {
      const target =
        pipeline.state.mode === "fix"
          ? pipeline.state.fixContext?.path
          : "index.html";
      void loadFiles(target ?? undefined);
      void onArtifactsChanged();
    }
  }, [pipeline.state?.status, pipeline.state?.step, pipeline.state?.mode]);

  async function save() {
    if (!activePath) return;
    setBusy("save");
    try {
      const next = await api.writeComposition(slug, activePath, content);
      setDoc(next);
      setSavedContent(next.content);
      await onArtifactsChanged();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("none");
    }
  }

  async function generate() {
    setErr(null);
    try {
      await pipeline.run("composition");
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function doLint() {
    setBusy("lint");
    setErr(null);
    try {
      const r = await api.runLint(slug);
      setLint(r);
      setTab("lint");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("none");
    }
  }

  async function doInspect() {
    setBusy("inspect");
    setErr(null);
    try {
      const r = await api.runInspect(slug);
      setInspect(r);
      setTab("inspect");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("none");
    }
  }

  async function startPreview() {
    setPreviewBusy(true);
    try {
      const next = await api.startPreview(slug);
      setPreview(next);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setPreviewBusy(false);
    }
  }

  async function stopPreview() {
    setPreviewBusy(true);
    try {
      const next = await api.stopPreview();
      setPreview(next);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setPreviewBusy(false);
    }
  }

  async function runFix() {
    if (!activePath) return;
    if (!fixInstruction.trim() && (lint?.findings.length ?? 0) === 0 && (inspect?.issues.length ?? 0) === 0) {
      setErr("Add an instruction or run lint/inspect first.");
      return;
    }
    try {
      await api.pipelineFix(slug, {
        path: activePath,
        instruction: fixInstruction,
        lintFindings: lint?.findings ?? [],
        inspectIssues: inspect?.issues ?? [],
      });
      // pipeline SSE will mirror partial output into the editor.
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function deleteFile() {
    if (!activePath || activePath === "index.html") return;
    if (!confirm(`Delete ${activePath}?`)) return;
    setBusy("delete");
    try {
      const r = await api.deleteComposition(slug, activePath);
      if ("ok" in r && !r.ok) throw new Error(r.error);
      await loadFiles();
      await onArtifactsChanged();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("none");
    }
  }

  const dirty = content !== savedContent;
  const generating =
    pipeline.state?.status === "running" && pipeline.state.step === "composition";
  const otherStreaming =
    pipeline.state?.status === "running" &&
    pipeline.state.step !== "composition";
  const stepDone =
    !!files && files.some((f) => f.isIndex && f.sizeBytes > 0);
  const hasGemini = pipeline.state?.geminiConfigured ?? false;
  const previewUrl = preview?.running && preview.slug === slug
    ? `/p/${encodeURIComponent(slug)}/preview/`
    : null;

  return (
    <div className="flex h-full flex-col p-6">
      <StepHeader
        stepNumber={7}
        title="Composition"
        subtitle="Edit index.html and per-beat compositions. Lint and inspect run the bundled HyperFrames CLI tools — Gemini can take their findings and rewrite the file."
        done={stepDone}
        actions={
          <>
            <button
              onClick={save}
              disabled={!activePath || busy !== "none" || !dirty || generating}
              className="rounded-md border border-ink-600 px-3 py-1.5 text-sm text-zinc-200 hover:bg-ink-700 disabled:opacity-40"
            >
              {busy === "save" ? "Saving…" : dirty ? "Save" : "Saved"}
            </button>
            <button
              onClick={doLint}
              disabled={busy !== "none" || generating || !files?.length}
              className="rounded-md border border-ink-600 px-3 py-1.5 text-sm text-zinc-200 hover:bg-ink-700 disabled:opacity-40"
            >
              {busy === "lint" ? "Linting…" : "Lint"}
            </button>
            <button
              onClick={doInspect}
              disabled={busy !== "none" || generating || !files?.length}
              className="rounded-md border border-ink-600 px-3 py-1.5 text-sm text-zinc-200 hover:bg-ink-700 disabled:opacity-40"
              title="Bundles + serves the project, then runs headless Chrome — slow."
            >
              {busy === "inspect" ? "Inspecting…" : "Inspect"}
            </button>
            {generating ? (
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
                      ? "Save your edits first"
                      : otherStreaming
                        ? "Another step is generating"
                        : "Generate index.html from STORYBOARD.md"
                }
                className="rounded-md bg-accent-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-400 disabled:opacity-40"
              >
                Generate index.html
              </button>
            )}
          </>
        }
      />

      {err && (
        <div className="mt-3 rounded-md border border-err/30 bg-err/10 p-3 text-xs text-red-300">
          {err}
        </div>
      )}
      {generating && pipeline.state && (
        <div className="mt-3 rounded-md border border-accent-500/30 bg-accent-500/10 p-3 text-xs text-accent-400">
          {pipeline.state.mode === "fix"
            ? `Fixing ${pipeline.state.fixContext?.path}… ${pipeline.state.partial.length} chars`
            : `Generating composition… ${pipeline.state.partial.length} chars`}
        </div>
      )}

      <div className="mt-4 grid min-h-0 flex-1 gap-4 lg:grid-cols-[14rem_minmax(0,1fr)_24rem]">
        {/* Left: file list */}
        <FileList
          files={files}
          activePath={activePath}
          onOpen={openFile}
          onDelete={deleteFile}
          dirty={dirty}
        />

        {/* Centre: editor */}
        <div className="flex min-w-0 min-h-0 flex-col rounded-lg border border-ink-700 bg-ink-800">
          <div className="flex items-center justify-between border-b border-ink-700 px-3 py-1.5">
            <div className="truncate font-mono text-xs text-zinc-300">
              {activePath ?? "(no file)"}
            </div>
            <div className="text-[10px] text-zinc-500">
              {doc
                ? `${formatBytes(doc.size)} · saved ${formatRelativeTime(doc.mtime)}`
                : "—"}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {activePath ? (
              <CodeMirror
                value={content}
                height="100%"
                theme="dark"
                extensions={[htmlLang({ matchClosingTags: true, autoCloseTags: true })]}
                onChange={(v) => {
                  if (!ourGenerating && !ourFixing) setContent(v);
                }}
                editable={!ourGenerating && !ourFixing}
                basicSetup={{
                  lineNumbers: true,
                  highlightActiveLine: true,
                  foldGutter: true,
                  bracketMatching: true,
                }}
                style={{ fontSize: 12 }}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
                    e.preventDefault();
                    void save();
                  }
                }}
              />
            ) : (
              <div className="flex h-full items-center justify-center p-6 text-sm text-zinc-500">
                {files?.length === 0
                  ? "No composition files yet. Click 'Generate index.html' if STORYBOARD.md is ready."
                  : "Select a file from the left."}
              </div>
            )}
          </div>
        </div>

        {/* Right: preview / lint / inspect / fix */}
        <aside className="flex min-h-0 flex-col rounded-lg border border-ink-700 bg-ink-800">
          <div className="flex shrink-0 items-center justify-between border-b border-ink-700 px-3 py-1.5">
            <div className="flex gap-1">
              {(["preview", "lint", "inspect", "fix"] as RightTab[]).map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={`rounded px-2 py-1 text-xs ${
                    tab === t
                      ? "bg-ink-700 text-zinc-100"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {t.charAt(0).toUpperCase() + t.slice(1)}
                  {t === "lint" && lint
                    ? ` (${lint.errorCount + lint.warningCount})`
                    : t === "inspect" && inspect
                      ? ` (${inspect.errorCount + inspect.warningCount})`
                      : ""}
                </button>
              ))}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {tab === "preview" && (
              <PreviewPane
                slug={slug}
                preview={preview}
                previewUrl={previewUrl}
                busy={previewBusy}
                onStart={startPreview}
                onStop={stopPreview}
              />
            )}
            {tab === "lint" && <LintPane result={lint} />}
            {tab === "inspect" && <InspectPane result={inspect} />}
            {tab === "fix" && (
              <FixPane
                hasGemini={hasGemini}
                disabled={generating || otherStreaming || dirty || !activePath}
                instruction={fixInstruction}
                onChange={setFixInstruction}
                onRun={runFix}
                lintCount={lint?.findings.length ?? 0}
                inspectCount={inspect?.issues.length ?? 0}
                activePath={activePath}
              />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

function FileList({
  files,
  activePath,
  onOpen,
  onDelete,
  dirty,
}: {
  files: CompositionFile[] | null;
  activePath: string | null;
  onOpen: (p: string) => void;
  onDelete: () => void;
  dirty: boolean;
}) {
  if (!files) {
    return (
      <div className="rounded-lg border border-ink-700 bg-ink-800 p-3 text-xs text-zinc-500">
        Loading files…
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-col rounded-lg border border-ink-700 bg-ink-800">
      <div className="border-b border-ink-700 px-3 py-1.5 text-[10px] uppercase tracking-wider text-zinc-500">
        Files ({files.length})
      </div>
      <ul className="min-h-0 flex-1 overflow-auto py-1">
        {files.map((f) => {
          const active = f.path === activePath;
          return (
            <li key={f.path}>
              <button
                onClick={() => {
                  if (!active && dirty) {
                    if (!confirm("You have unsaved changes. Discard them?")) return;
                  }
                  onOpen(f.path);
                }}
                className={`block w-full truncate px-3 py-1.5 text-left text-xs ${
                  active
                    ? "bg-ink-700 text-zinc-100"
                    : "text-zinc-400 hover:bg-ink-700/40 hover:text-zinc-200"
                }`}
                title={f.path}
              >
                <span className="font-mono">{f.name}</span>
                {f.isIndex && (
                  <span className="ml-2 rounded border border-emerald-500/40 bg-emerald-500/10 px-1 py-0 text-[9px] uppercase text-emerald-300">
                    index
                  </span>
                )}
                {f.beatNumber !== null && (
                  <span className="ml-2 text-[10px] text-zinc-500">
                    beat {f.beatNumber}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="border-t border-ink-700 px-2 py-1.5 text-right">
        <button
          onClick={onDelete}
          disabled={!activePath || activePath === "index.html"}
          className="rounded border border-ink-600 px-2 py-0.5 text-[11px] text-zinc-400 hover:border-err/40 hover:text-red-300 disabled:opacity-30"
        >
          Delete file
        </button>
      </div>
    </div>
  );
}

function PreviewPane({
  preview,
  previewUrl,
  busy,
  onStart,
  onStop,
}: {
  slug: string;
  preview: PreviewState | null;
  previewUrl: string | null;
  busy: boolean;
  onStart: () => void;
  onStop: () => void;
}) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center justify-between border-b border-ink-700 px-3 py-1.5 text-xs text-zinc-400">
        {preview?.running ? (
          <span className="flex items-center gap-1 text-emerald-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            preview :{preview.port}
          </span>
        ) : (
          <span className="text-zinc-500">preview idle</span>
        )}
        {preview?.running ? (
          <button
            onClick={onStop}
            disabled={busy}
            className="rounded border border-ink-600 px-2 py-0.5 text-[11px] text-zinc-300 hover:border-err/40 hover:text-red-300 disabled:opacity-40"
          >
            Stop
          </button>
        ) : (
          <button
            onClick={onStart}
            disabled={busy}
            className="rounded bg-accent-500 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-accent-400 disabled:opacity-40"
          >
            {busy ? "…" : "Start preview"}
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 bg-ink-900">
        {previewUrl ? (
          <iframe
            src={previewUrl}
            className="h-full w-full border-0"
            title="composition preview"
          />
        ) : (
          <div className="flex h-full items-center justify-center px-4 text-center text-xs text-zinc-500">
            Preview server is not running. Click <strong>Start preview</strong>{" "}
            to launch one on the configured internal port — only one preview is
            ever active at a time, replacing any existing one.
          </div>
        )}
      </div>
    </div>
  );
}

function LintPane({ result }: { result: LintResult | null }) {
  if (!result) {
    return (
      <p className="p-4 text-xs text-zinc-500">
        Run <strong>Lint</strong> to check for structural issues.
      </p>
    );
  }
  if (result.findings.length === 0) {
    return (
      <p className="p-4 text-xs text-emerald-300">
        ✓ No findings ({result.errorCount} errors, {result.warningCount} warnings,{" "}
        {result.infoCount} info).
      </p>
    );
  }
  return (
    <ul className="divide-y divide-ink-700 text-xs">
      {result.findings.map((f, i) => (
        <li key={i} className="space-y-1 p-3">
          <div className="flex items-baseline justify-between gap-2">
            <span
              className={
                f.severity === "error"
                  ? "rounded bg-err/20 px-1.5 py-0.5 text-[10px] uppercase text-red-300"
                  : f.severity === "warning"
                    ? "rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] uppercase text-amber-300"
                    : "rounded bg-zinc-700 px-1.5 py-0.5 text-[10px] uppercase text-zinc-300"
              }
            >
              {f.severity}
            </span>
            <code className="text-[10px] text-zinc-500">{f.code}</code>
          </div>
          <p className="text-zinc-200">{f.message}</p>
          {f.fixHint && <p className="text-[11px] text-zinc-400">{f.fixHint}</p>}
          {f.elementId && (
            <p className="text-[10px] text-zinc-500">#{f.elementId}</p>
          )}
        </li>
      ))}
    </ul>
  );
}

function InspectPane({ result }: { result: InspectResult | null }) {
  if (!result) {
    return (
      <p className="p-4 text-xs text-zinc-500">
        Run <strong>Inspect</strong> to check for layout overflow at runtime.
      </p>
    );
  }
  if (result.issues.length === 0) {
    return (
      <p className="p-4 text-xs text-emerald-300">
        ✓ No layout issues across sampled timestamps.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-ink-700 text-xs">
      {result.issues.map((i, idx) => (
        <li key={idx} className="space-y-1 p-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="rounded bg-err/20 px-1.5 py-0.5 text-[10px] uppercase text-red-300">
              {i.severity ?? "issue"}
            </span>
            {i.timestamp !== undefined && (
              <code className="text-[10px] text-zinc-500">t={i.timestamp}</code>
            )}
          </div>
          {i.message && <p className="text-zinc-200">{i.message}</p>}
          {i.fixHint && <p className="text-[11px] text-zinc-400">{i.fixHint}</p>}
          {i.selector && (
            <p className="text-[10px] text-zinc-500 font-mono">{i.selector}</p>
          )}
        </li>
      ))}
    </ul>
  );
}

function FixPane({
  hasGemini,
  disabled,
  instruction,
  onChange,
  onRun,
  lintCount,
  inspectCount,
  activePath,
}: {
  hasGemini: boolean;
  disabled: boolean;
  instruction: string;
  onChange: (v: string) => void;
  onRun: () => void;
  lintCount: number;
  inspectCount: number;
  activePath: string | null;
}) {
  return (
    <div className="space-y-3 p-3 text-xs">
      <p className="text-zinc-400">
        Asks Gemini to rewrite{" "}
        <code className="text-zinc-300">{activePath ?? "—"}</code> using your
        instruction plus any current lint and inspect findings.
      </p>
      <div className="flex gap-2 text-[11px] text-zinc-500">
        <span>{lintCount} lint findings attached</span>
        <span>·</span>
        <span>{inspectCount} inspect findings attached</span>
      </div>
      <textarea
        rows={6}
        value={instruction}
        onChange={(e) => onChange(e.target.value)}
        placeholder='e.g. "Tighten the hero animation. The chip should fade in over 600ms not 1500ms."'
        className="w-full resize-y rounded border border-ink-600 bg-ink-900 px-3 py-2 text-zinc-100 outline-none focus:border-accent-500"
      />
      <button
        onClick={onRun}
        disabled={!hasGemini || disabled}
        className="w-full rounded-md bg-accent-500 px-3 py-1.5 font-medium text-white hover:bg-accent-400 disabled:opacity-40"
      >
        Ask Gemini to fix
      </button>
      {!hasGemini && (
        <p className="text-amber-300">
          Set <code>GEMINI_API_KEY</code> in <code>.env</code>.
        </p>
      )}
    </div>
  );
}
