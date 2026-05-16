import { useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  type Asset,
  type AssetType,
  type CaptureSnapshot,
} from "../lib/api";
import { formatBytes, formatRelativeTime } from "../lib/format";
import { TokensPanel } from "../components/TokensPanel";

interface Props {
  slug: string;
  onArtifactsChanged: () => Promise<void> | void;
}

export function Capture({ slug, onArtifactsChanged }: Props) {
  const [snapshot, setSnapshot] = useState<CaptureSnapshot | null>(null);
  const [assets, setAssets] = useState<Asset[] | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const logRef = useRef<HTMLPreElement | null>(null);

  // Load initial state.
  useEffect(() => {
    setSnapshot(null);
    setAssets(null);
    setErr(null);
    Promise.all([
      api.captureStatus(slug),
      api.steps(slug),
      api.listAssets(slug).catch(() => ({ assets: [] as Asset[] })),
    ])
      .then(([snap, stepData, assetData]) => {
        setSnapshot(snap);
        setAssets(assetData.assets);
        // Pre-fill URL from existing capture or project source.
        setUrl(snap.url || stepData.project.sourceUrl || "");
      })
      .catch((e) => setErr((e as Error).message));
  }, [slug]);

  // Subscribe to SSE while running OR until the user navigates away.
  useEffect(() => {
    const es = new EventSource(api.captureStreamUrl(slug));
    es.addEventListener("status", (e) => {
      try {
        const snap = JSON.parse((e as MessageEvent).data) as CaptureSnapshot;
        setSnapshot(snap);
        if (snap.status === "done" || snap.status === "error" || snap.status === "cancelled") {
          // Refresh assets + step status when a run finishes.
          api.listAssets(slug).then(({ assets }) => setAssets(assets)).catch(() => {});
          void onArtifactsChanged();
        }
      } catch {
        /* ignore */
      }
    });
    es.addEventListener("log", (e) => {
      const line = (e as MessageEvent).data;
      setSnapshot((prev) => {
        if (!prev) return prev;
        const log = [...prev.log, line];
        if (log.length > 2000) log.splice(0, log.length - 2000);
        return { ...prev, log };
      });
    });
    es.onerror = () => {
      // EventSource auto-reconnects with Last-Event-ID; nothing to do.
    };
    return () => es.close();
  }, [slug, onArtifactsChanged]);

  // Auto-scroll log.
  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [snapshot?.log.length]);

  async function start() {
    if (!url.trim()) {
      setErr("Enter a URL first.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const snap = await api.startCapture(slug, url.trim());
      setSnapshot(snap);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    try {
      const snap = await api.cancelCapture(slug);
      setSnapshot(snap);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const running = snapshot?.status === "running";
  const stepDone = (assets?.length ?? 0) > 0;

  return (
    <div className="mx-auto max-w-5xl p-8">
      <div className="text-[10px] uppercase tracking-[0.18em] text-zinc-500">
        Step 1 of 8 ·{" "}
        {stepDone ? (
          <span className="text-emerald-400">Generated</span>
        ) : (
          <span className="text-zinc-400">Pending</span>
        )}
      </div>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">Capture</h1>
      <p className="mt-2 max-w-xl text-sm text-zinc-400">
        Extract screenshots, design tokens, fonts, assets, and animations from a
        live URL. Gemini vision adds rich descriptions when{" "}
        <code className="rounded bg-ink-800 px-1 text-zinc-300">
          GEMINI_API_KEY
        </code>{" "}
        is set in your <code className="text-zinc-300">.env</code>.
      </p>

      <div className="mt-6 rounded-lg border border-ink-700 bg-ink-800 p-4">
        <label className="mb-2 block text-[10px] uppercase tracking-wider text-zinc-500">
          URL
        </label>
        <div className="flex gap-2">
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            disabled={running}
            placeholder="https://example.com"
            className="flex-1 rounded-md border border-ink-600 bg-ink-900 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-accent-500 disabled:opacity-60"
          />
          {running ? (
            <button
              onClick={cancel}
              className="rounded-md border border-ink-600 px-3 py-2 text-sm text-zinc-300 hover:border-err/40 hover:text-red-300"
            >
              Cancel
            </button>
          ) : (
            <button
              onClick={start}
              disabled={busy || !url.trim()}
              className="rounded-md bg-accent-500 px-4 py-2 text-sm font-medium text-white hover:bg-accent-400 disabled:opacity-40"
            >
              {busy ? "Starting…" : "Run capture"}
            </button>
          )}
        </div>
        <CaptureStatusLine snapshot={snapshot} />
        {err && (
          <p className="mt-2 rounded border border-err/30 bg-err/10 p-2 text-xs text-red-300">
            {err}
          </p>
        )}
      </div>

      {snapshot && snapshot.log.length > 0 && (
        <details
          open={running || snapshot.status === "error"}
          className="mt-4 rounded-lg border border-ink-700 bg-ink-900"
        >
          <summary className="cursor-pointer px-4 py-2 text-xs uppercase tracking-wider text-zinc-400">
            Log ({snapshot.log.length} lines)
          </summary>
          <pre
            ref={logRef}
            className="max-h-72 overflow-auto whitespace-pre-wrap break-all px-4 pb-3 font-mono text-[11px] leading-relaxed text-zinc-300"
          >
            {snapshot.log.join("\n")}
          </pre>
        </details>
      )}

      <div className="mt-6">
        <TokensPanel slug={slug} refreshKey={assets?.length ?? 0} />
      </div>

      <AssetsGrid
        slug={slug}
        assets={assets}
        onChange={() =>
          api.listAssets(slug).then(({ assets }) => setAssets(assets))
        }
      />
    </div>
  );
}

function CaptureStatusLine({ snapshot }: { snapshot: CaptureSnapshot | null }) {
  if (!snapshot) return null;
  const dot =
    snapshot.status === "running"
      ? "bg-amber-400 animate-pulse"
      : snapshot.status === "done"
        ? "bg-emerald-400"
        : snapshot.status === "error"
          ? "bg-red-400"
          : snapshot.status === "cancelled"
            ? "bg-zinc-500"
            : "bg-zinc-600";
  return (
    <div className="mt-3 flex items-center gap-2 text-xs text-zinc-500">
      <span className={`inline-block h-2 w-2 rounded-full ${dot}`} />
      <span className="capitalize text-zinc-300">{snapshot.status}</span>
      {snapshot.startedAt && (
        <span>started {formatRelativeTime(snapshot.startedAt)}</span>
      )}
      {snapshot.endedAt && snapshot.status !== "running" && (
        <span>· finished {formatRelativeTime(snapshot.endedAt)}</span>
      )}
      {snapshot.exitCode !== null && snapshot.status !== "running" && (
        <span>· exit {snapshot.exitCode}</span>
      )}
    </div>
  );
}

function AssetsGrid({
  slug,
  assets,
  onChange,
}: {
  slug: string;
  assets: Asset[] | null;
  onChange: () => Promise<void> | void;
}) {
  const [bulkBusy, setBulkBusy] = useState<{ done: number; total: number } | null>(
    null,
  );
  const [bulkErr, setBulkErr] = useState<string | null>(null);

  const grouped = useMemo(() => {
    if (!assets) return null;
    const map = new Map<AssetType, Asset[]>();
    for (const a of assets) {
      const list = map.get(a.type) ?? [];
      list.push(a);
      map.set(a.type, list);
    }
    return map;
  }, [assets]);

  // Images without a description are the candidates for bulk Gemini-describe.
  const missing = useMemo(() => {
    if (!assets) return [];
    return assets.filter(
      (a) =>
        (a.type === "image" || a.type === "svg") &&
        !a.description.trim(),
    );
  }, [assets]);

  async function describeMissing() {
    if (missing.length === 0) return;
    setBulkErr(null);
    setBulkBusy({ done: 0, total: missing.length });
    // Process in small batches so the UI updates progressively while staying
    // polite to Gemini's free-tier RPM.
    const BATCH = 4;
    for (let i = 0; i < missing.length; i += BATCH) {
      const slice = missing.slice(i, i + BATCH);
      try {
        await api.describeAssets(
          slug,
          slice.map((a) => a.path),
        );
      } catch (e) {
        setBulkErr((e as Error).message);
        break;
      }
      setBulkBusy({ done: Math.min(i + BATCH, missing.length), total: missing.length });
    }
    setBulkBusy(null);
    await onChange();
  }

  if (!grouped) {
    return (
      <p className="mt-6 text-sm text-zinc-500">Loading assets…</p>
    );
  }
  if (assets!.length === 0) {
    return (
      <p className="mt-6 rounded-md border border-dashed border-ink-600 p-6 text-center text-sm text-zinc-500">
        No assets yet. Run a capture above.
      </p>
    );
  }
  return (
    <div className="mt-8 space-y-6">
      {missing.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-ink-700 bg-ink-800 p-3">
          <div className="text-xs text-zinc-400">
            <span className="text-zinc-200">{missing.length}</span> image
            {missing.length === 1 ? "" : "s"} without a description.{" "}
            <span className="text-zinc-500">
              Gemini vision can fill these in (~$0.001/image, Flash model).
            </span>
          </div>
          <button
            onClick={describeMissing}
            disabled={bulkBusy !== null}
            className="rounded-md bg-accent-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-400 disabled:opacity-40"
          >
            {bulkBusy
              ? `Describing ${bulkBusy.done}/${bulkBusy.total}…`
              : `✨ Describe ${missing.length} missing`}
          </button>
        </div>
      )}
      {bulkErr && (
        <div className="rounded-md border border-err/30 bg-err/10 p-3 text-xs text-red-300">
          {bulkErr}
        </div>
      )}
      {[...grouped.entries()].map(([type, list]) => (
        <section key={type}>
          <h3 className="mb-2 text-[10px] uppercase tracking-[0.18em] text-zinc-500">
            {type} ({list.length})
          </h3>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {list.map((a) => (
              <AssetCard key={a.path} slug={slug} asset={a} onChange={onChange} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function AssetCard({
  slug,
  asset,
  onChange,
}: {
  slug: string;
  asset: Asset;
  onChange: () => Promise<void> | void;
}) {
  const [desc, setDesc] = useState(asset.description);
  const [savedDesc, setSavedDesc] = useState(asset.description);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [describing, setDescribing] = useState(false);
  const fileUrl = api.fileUrl(slug, asset.path);
  const dirty = desc !== savedDesc;
  const isImage = asset.type === "image" || asset.type === "svg";

  async function save() {
    setBusy(true);
    try {
      await api.setAssetDescription(slug, asset.path, desc);
      setSavedDesc(desc);
      setSavedAt(Date.now());
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function describeWithAi() {
    setDescribing(true);
    try {
      const { results } = await api.describeAssets(slug, [asset.path]);
      const r = results[0];
      if (!r) throw new Error("no result returned");
      if (!r.ok) throw new Error(r.error);
      setDesc(r.description);
      setSavedDesc(r.description);
      setSavedAt(Date.now());
      await onChange();
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setDescribing(false);
    }
  }

  async function onDelete() {
    if (!confirm(`Delete ${asset.name}?`)) return;
    try {
      await api.deleteAsset(slug, asset.path);
      await onChange();
    } catch (e) {
      alert((e as Error).message);
    }
  }

  return (
    <article className="overflow-hidden rounded-lg border border-ink-700 bg-ink-800">
      <a href={fileUrl} target="_blank" rel="noreferrer" className="block">
        {asset.type === "image" || asset.type === "svg" ? (
          <img
            src={fileUrl}
            alt={asset.name}
            loading="lazy"
            className="h-40 w-full bg-ink-900 object-contain"
          />
        ) : (
          <div className="flex h-40 w-full items-center justify-center bg-ink-900 text-xs uppercase text-zinc-500">
            {asset.type}
          </div>
        )}
      </a>
      <div className="space-y-2 p-3">
        <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500">
          <span className="truncate font-mono" title={asset.path}>
            {asset.name}
          </span>
          <span className="shrink-0">{formatBytes(asset.sizeBytes)}</span>
        </div>
        <textarea
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          placeholder="Description (Gemini-generated, editable)…"
          rows={3}
          className="w-full resize-y rounded border border-ink-600 bg-ink-900 px-2 py-1 text-xs text-zinc-200 outline-none focus:border-accent-500"
        />
        <div className="flex items-center justify-between">
          <span className="text-[10px] text-zinc-500">
            {asset.hasOverride
              ? "User-edited"
              : asset.description
                ? "Auto-detected"
                : "—"}
            {savedAt && Date.now() - savedAt < 4000 && " · saved"}
          </span>
          <div className="flex items-center gap-2">
            {isImage && (
              <button
                onClick={describeWithAi}
                disabled={describing || busy}
                title="Describe this image with Gemini vision"
                className="rounded border border-ink-600 px-2 py-0.5 text-[11px] text-zinc-300 hover:border-accent-500/60 hover:text-accent-300 disabled:opacity-40"
              >
                {describing ? "✨ Describing…" : "✨ Describe"}
              </button>
            )}
            <button
              onClick={onDelete}
              className="rounded border border-ink-600 px-2 py-0.5 text-[11px] text-zinc-400 hover:border-err/40 hover:text-red-300"
            >
              Delete
            </button>
            <button
              onClick={save}
              disabled={busy || !dirty}
              className="rounded bg-accent-500 px-2.5 py-0.5 text-[11px] font-medium text-white hover:bg-accent-400 disabled:opacity-40"
            >
              {busy ? "…" : dirty ? "Save" : "Saved"}
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
