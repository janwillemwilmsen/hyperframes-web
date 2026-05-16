import { useEffect, useMemo, useState } from "react";
import { api, type Asset } from "../lib/api";
import { formatBytes } from "../lib/format";

interface Props {
  slug: string;
  open: boolean;
  alreadyPinned: string[];
  onPick: (path: string) => void;
  onClose: () => void;
}

export function AssetPicker({
  slug,
  open,
  alreadyPinned,
  onPick,
  onClose,
}: Props) {
  const [assets, setAssets] = useState<Asset[] | null>(null);
  const [filter, setFilter] = useState("");
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErr(null);
    setAssets(null);
    api
      .listAssets(slug)
      .then(({ assets }) => setAssets(assets))
      .catch((e) => setErr((e as Error).message));
  }, [open, slug]);

  // Close on ESC
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const visible = useMemo(() => {
    if (!assets) return [];
    const f = filter.trim().toLowerCase();
    const all = assets.filter((a) => a.type !== "json" && a.type !== "markdown");
    if (!f) return all;
    return all.filter(
      (a) =>
        a.path.toLowerCase().includes(f) ||
        a.description.toLowerCase().includes(f),
    );
  }, [assets, filter]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-6"
      onClick={onClose}
    >
      <div
        className="flex h-full max-h-[80vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-ink-600 bg-ink-800 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex shrink-0 items-center justify-between border-b border-ink-700 px-4 py-3">
          <div>
            <div className="text-[10px] uppercase tracking-[0.18em] text-zinc-500">
              Pin asset
            </div>
            <h3 className="text-sm font-medium text-zinc-100">
              Choose from captures
            </h3>
          </div>
          <button
            onClick={onClose}
            className="rounded border border-ink-600 px-2 py-1 text-xs text-zinc-300 hover:bg-ink-700"
          >
            Close
          </button>
        </header>
        <div className="shrink-0 border-b border-ink-700 px-4 py-2">
          <input
            autoFocus
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter by path or description…"
            className="w-full rounded border border-ink-600 bg-ink-900 px-3 py-1.5 text-sm text-zinc-100 outline-none focus:border-accent-500"
          />
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4">
          {err && (
            <p className="rounded border border-err/30 bg-err/10 p-3 text-xs text-red-300">
              {err}
            </p>
          )}
          {!assets ? (
            <p className="text-xs text-zinc-500">Loading assets…</p>
          ) : visible.length === 0 ? (
            <p className="text-xs text-zinc-500">
              {assets.length === 0
                ? "No capture assets yet — run the Capture step first."
                : "No matches."}
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {visible.map((a) => {
                const pinned = alreadyPinned.includes(a.path);
                const url = api.fileUrl(slug, a.path);
                const isImg = a.type === "image" || a.type === "svg";
                return (
                  <button
                    key={a.path}
                    type="button"
                    onClick={() => {
                      if (!pinned) {
                        onPick(a.path);
                        onClose();
                      }
                    }}
                    disabled={pinned}
                    className={`group flex flex-col overflow-hidden rounded border text-left ${
                      pinned
                        ? "border-emerald-500/40 bg-emerald-500/5 opacity-60"
                        : "border-ink-700 bg-ink-900 hover:border-accent-500"
                    }`}
                  >
                    {isImg ? (
                      <img
                        src={url}
                        alt={a.path}
                        loading="lazy"
                        className="h-24 w-full bg-black/30 object-contain"
                      />
                    ) : (
                      <div className="flex h-24 w-full items-center justify-center bg-black/30 text-[10px] uppercase text-zinc-500">
                        {a.type}
                      </div>
                    )}
                    <div className="space-y-0.5 px-2 py-1.5 text-[11px]">
                      <div
                        className="truncate font-mono text-zinc-200"
                        title={a.path}
                      >
                        {a.name}
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        {formatBytes(a.sizeBytes)} · {a.type}
                        {pinned && (
                          <span className="ml-1 text-emerald-300">· pinned</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
