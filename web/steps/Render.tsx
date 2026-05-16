import { useEffect, useRef, useState } from "react";
import {
  api,
  type RenderFile,
  type RenderFormat,
  type RenderFps,
  type RenderParams,
  type RenderQuality,
  type RenderSnapshot,
} from "../lib/api";
import { StepHeader } from "../components/StepHeader";
import { formatBytes, formatRelativeTime } from "../lib/format";

interface Props {
  slug: string;
  onArtifactsChanged: () => Promise<void> | void;
}

const DEFAULT_NAME = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `render-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.mp4`;
};

export function Render({ slug, onArtifactsChanged }: Props) {
  const [files, setFiles] = useState<RenderFile[] | null>(null);
  const [snap, setSnap] = useState<RenderSnapshot | null>(null);
  const [params, setParams] = useState<RenderParams>({
    fileName: DEFAULT_NAME(),
    format: "mp4",
    fps: 30,
    quality: "standard",
    useGpu: false,
    useDocker: false,
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dismissedRunId, setDismissedRunId] = useState<string | null>(null);

  async function refresh() {
    try {
      const [{ files }, status] = await Promise.all([
        api.listRenders(slug),
        api.renderStatus(slug).catch(() => null),
      ]);
      setFiles(files);
      if (status) setSnap(status);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  useEffect(() => {
    void refresh();
  }, [slug]);

  // Live SSE.
  useEffect(() => {
    const es = new EventSource(api.renderStreamUrl(slug));
    es.addEventListener("status", (e) => {
      try {
        const s = JSON.parse((e as MessageEvent).data) as RenderSnapshot;
        setSnap(s);
        if (s.status === "done" || s.status === "error" || s.status === "cancelled") {
          api.listRenders(slug).then(({ files }) => setFiles(files)).catch(() => {});
          void onArtifactsChanged();
        }
      } catch {
        /* ignore */
      }
    });
    es.addEventListener("log", (e) => {
      const line = (e as MessageEvent).data;
      setSnap((prev) => (prev ? { ...prev, log: [...prev.log, line] } : prev));
    });
    return () => es.close();
  }, [slug, onArtifactsChanged]);

  async function start() {
    setBusy(true);
    setErr(null);
    try {
      const next = await api.renderStart(slug, params);
      setSnap(next);
      // Auto-rotate the suggested name so the next render doesn't clash.
      setParams((p) => ({ ...p, fileName: DEFAULT_NAME() }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    try {
      const next = await api.renderCancel(slug);
      setSnap(next);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function deleteFile(name: string) {
    if (!confirm(`Delete ${name}?`)) return;
    try {
      const r = await api.deleteRender(slug, name);
      if ("ok" in r && !r.ok) throw new Error(r.error);
      await refresh();
      await onArtifactsChanged();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  // Keep filename extension in sync with format.
  useEffect(() => {
    setParams((p) => {
      const expected = `.${p.format}`;
      if (p.fileName.toLowerCase().endsWith(expected)) return p;
      const stripped = p.fileName.replace(/\.(mp4|webm|mov)$/i, "");
      return { ...p, fileName: `${stripped}${expected}` };
    });
  }, [params.format]);

  const running = snap?.status === "running";
  const stepDone = (files?.length ?? 0) > 0;

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-8">
      <StepHeader
        stepNumber={8}
        title="Render"
        subtitle="Encode index.html into MP4, WebM (with transparency), or MOV. Each render runs through the deterministic seek-and-capture pipeline — frame count is independent of wall-clock."
        done={stepDone}
        actions={
          running ? (
            <button
              onClick={cancel}
              className="rounded-md border border-ink-600 px-3 py-1.5 text-sm text-zinc-300 hover:border-err/40 hover:text-red-300"
            >
              Cancel
            </button>
          ) : (
            <button
              onClick={start}
              disabled={busy || !params.fileName.trim()}
              className="rounded-md bg-accent-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-400 disabled:opacity-40"
            >
              {busy ? "Starting…" : "Start render"}
            </button>
          )
        }
      />

      {err && (
        <div className="rounded-md border border-err/30 bg-err/10 p-3 text-xs text-red-300">
          {err}
        </div>
      )}

      <RenderForm params={params} onChange={setParams} disabled={running} />
      <CurrentRun
        snap={snap}
        slug={slug}
        dismissedRunId={dismissedRunId}
        onDismiss={() => setDismissedRunId(snap?.startedAt ?? null)}
      />
      <RenderList
        slug={slug}
        files={files}
        onDelete={deleteFile}
        onRefresh={refresh}
      />
    </div>
  );
}

function RenderForm({
  params,
  onChange,
  disabled,
}: {
  params: RenderParams;
  onChange: (p: RenderParams) => void;
  disabled: boolean;
}) {
  function set<K extends keyof RenderParams>(key: K, value: RenderParams[K]) {
    onChange({ ...params, [key]: value });
  }
  return (
    <section className="rounded-lg border border-ink-700 bg-ink-800 p-4">
      <div className="mb-3 text-[10px] uppercase tracking-wider text-zinc-500">
        New render
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
        <Field label="Output filename">
          <input
            value={params.fileName}
            onChange={(e) => set("fileName", e.target.value)}
            disabled={disabled}
            className="w-full rounded border border-ink-600 bg-ink-900 px-2 py-1.5 font-mono text-sm text-zinc-100 outline-none focus:border-accent-500"
          />
        </Field>
        <Field label="Format">
          <select
            value={params.format}
            onChange={(e) => set("format", e.target.value as RenderFormat)}
            disabled={disabled}
            className="w-full rounded border border-ink-600 bg-ink-900 px-2 py-1.5 text-sm text-zinc-100"
          >
            <option value="mp4">mp4 (h264)</option>
            <option value="webm">webm (VP9 + alpha)</option>
            <option value="mov">mov</option>
          </select>
        </Field>
        <Field label="FPS">
          <select
            value={params.fps}
            onChange={(e) => set("fps", Number(e.target.value) as RenderFps)}
            disabled={disabled}
            className="w-full rounded border border-ink-600 bg-ink-900 px-2 py-1.5 text-sm text-zinc-100"
          >
            <option value={24}>24</option>
            <option value={30}>30</option>
            <option value={60}>60</option>
          </select>
        </Field>
        <Field label="Quality">
          <select
            value={params.quality}
            onChange={(e) => set("quality", e.target.value as RenderQuality)}
            disabled={disabled}
            className="w-full rounded border border-ink-600 bg-ink-900 px-2 py-1.5 text-sm text-zinc-100"
          >
            <option value="draft">draft (fast)</option>
            <option value="standard">standard</option>
            <option value="high">high</option>
          </select>
        </Field>
      </div>

      <div className="mt-3 flex flex-wrap gap-4 text-xs text-zinc-300">
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={params.useGpu}
            disabled={disabled}
            onChange={(e) => set("useGpu", e.target.checked)}
          />
          <span>
            GPU encoding{" "}
            <span className="text-[10px] text-zinc-500">
              (NVENC / VideoToolbox / VAAPI / QSV — auto-detected)
            </span>
          </span>
        </label>
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={params.useDocker}
            disabled={disabled}
            onChange={(e) => set("useDocker", e.target.checked)}
          />
          <span>
            Docker mode{" "}
            <span className="text-[10px] text-zinc-500">
              (deterministic; needs Docker installed)
            </span>
          </span>
        </label>
      </div>
    </section>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-1 text-[10px] uppercase tracking-wider text-zinc-500">
        {label}
      </div>
      {children}
    </div>
  );
}

function CurrentRun({
  snap,
  slug,
  dismissedRunId,
  onDismiss,
}: {
  snap: RenderSnapshot | null;
  slug: string;
  dismissedRunId: string | null;
  onDismiss: () => void;
}) {
  const logRef = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [snap?.log.length]);

  // Hide automatically on a clean success (the file already shows in the list
  // below). Keep visible while running, on errors, and on cancellation so the
  // user can see the log. Also hide after the user has explicitly dismissed
  // this particular run (keyed by startedAt so a *new* run reopens the panel).
  const autoHide = snap?.status === "done";
  const userHidden = !!snap?.startedAt && snap.startedAt === dismissedRunId;
  if (!snap || snap.status === "idle" || autoHide || userHidden) return null;
  const dot =
    snap.status === "running"
      ? "bg-amber-400 animate-pulse"
      : snap.status === "done"
        ? "bg-emerald-400"
        : snap.status === "error"
          ? "bg-red-400"
          : "bg-zinc-500";
  return (
    <section className="rounded-lg border border-ink-700 bg-ink-800 p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
        <span className={`h-2 w-2 rounded-full ${dot}`} />
        <span className="text-zinc-300 capitalize">{snap.status}</span>
        {snap.params && (
          <span className="font-mono text-[11px] text-zinc-500">
            {snap.params.fileName} · {snap.params.format} · {snap.params.fps}fps · {snap.params.quality}
          </span>
        )}
        {snap.startedAt && (
          <span>· started {formatRelativeTime(snap.startedAt)}</span>
        )}
        {snap.endedAt && snap.status !== "running" && (
          <span>· finished {formatRelativeTime(snap.endedAt)}</span>
        )}
        {snap.output?.durationSec && (
          <span>
            ·{" "}
            <span className="text-emerald-300">
              {snap.output.durationSec.toFixed(2)}s
            </span>
          </span>
        )}
        <button
          onClick={onDismiss}
          className="ml-auto rounded border border-ink-600 px-2 py-0.5 text-[10px] text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
          title="Dismiss this panel"
        >
          Dismiss
        </button>
      </div>
      {snap.error && (
        <p className="rounded border border-err/30 bg-err/10 p-2 text-xs text-red-300">
          {snap.error}
        </p>
      )}
      {snap.output && (
        <video
          src={api.fileUrl(slug, snap.output.path)}
          controls
          className="mt-3 max-h-72 w-full rounded bg-black"
        />
      )}
      {snap.log.length > 0 && (
        <details
          open={snap.status === "running" || snap.status === "error"}
          className="mt-3"
        >
          <summary className="cursor-pointer text-[10px] uppercase tracking-wider text-zinc-500">
            Log ({snap.log.length})
          </summary>
          <pre
            ref={logRef}
            className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap break-all rounded bg-ink-900 px-3 py-2 font-mono text-[11px] text-zinc-300"
          >
            {snap.log.join("\n")}
          </pre>
        </details>
      )}
    </section>
  );
}

function RenderList({
  slug,
  files,
  onDelete,
  onRefresh,
}: {
  slug: string;
  files: RenderFile[] | null;
  onDelete: (name: string) => void;
  onRefresh: () => Promise<void>;
}) {
  if (!files) return <p className="text-sm text-zinc-500">Loading renders…</p>;
  if (files.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-ink-600 p-6 text-center text-sm text-zinc-500">
        No renders yet. Configure above and click <strong>Start render</strong>.
      </p>
    );
  }
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[10px] uppercase tracking-[0.18em] text-zinc-500">
          Renders ({files.length})
        </h3>
        <button
          onClick={onRefresh}
          className="text-[11px] text-zinc-500 hover:text-zinc-200"
        >
          ↻ Refresh
        </button>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {files.map((f) => (
          <article
            key={f.fileName}
            className="rounded-lg border border-ink-700 bg-ink-800 p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-sm text-zinc-100">
                  {f.fileName}
                </div>
                <div className="mt-0.5 text-[11px] text-zinc-500">
                  {f.durationSec ? `${f.durationSec.toFixed(2)}s` : "duration ?"} ·{" "}
                  {formatBytes(f.sizeBytes)} · {f.format} · {formatRelativeTime(f.mtime)}
                </div>
              </div>
              <div className="flex shrink-0 gap-2">
                <a
                  href={api.fileUrl(slug, f.path)}
                  target="_blank"
                  rel="noreferrer"
                  download
                  className="rounded border border-ink-600 px-2 py-1 text-[11px] text-zinc-300 hover:bg-ink-700"
                  title="Download"
                >
                  ↓
                </a>
                <button
                  onClick={() => onDelete(f.fileName)}
                  className="rounded border border-ink-600 px-2 py-1 text-[11px] text-zinc-400 hover:border-err/40 hover:text-red-300"
                >
                  Delete
                </button>
              </div>
            </div>
            <video
              src={api.fileUrl(slug, f.path)}
              controls
              preload="metadata"
              className="mt-3 max-h-72 w-full rounded bg-black"
            />
          </article>
        ))}
      </div>
    </section>
  );
}
