import { useState } from "react";
import { api, type ParsedBeat } from "../lib/api";
import { beatEquals } from "../lib/storyboard";
import { AssetPicker } from "./AssetPicker";

interface Props {
  slug: string;
  beat: ParsedBeat;
  /** Original beat from disk — used to compute the per-beat dirty flag. */
  original: ParsedBeat | null;
  /** When the captured site has a known source URL, show it on pinned asset cards. */
  sourceUrl: string | null;
  onChange: (next: ParsedBeat) => void;
  onSave: () => Promise<void> | void;
  onReset: () => void;
  onAddPinnedAsset: (rel: string) => void;
  onRemovePinnedAsset: (rel: string) => void;
  busy: boolean;
}

function fmtSec(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return "—";
  if (Number.isInteger(sec)) return `${sec}s`;
  return `${Number(sec.toFixed(2))}s`;
}

export function BeatEditor({
  slug,
  beat,
  original,
  sourceUrl,
  onChange,
  onSave,
  onReset,
  onAddPinnedAsset,
  onRemovePinnedAsset,
  busy,
}: Props) {
  const [savedFlash, setSavedFlash] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const dirty = !original || !beatEquals(beat, original);
  const savedDuration = original?.durationSec ?? 0;

  function patch(patch: Partial<ParsedBeat>) {
    onChange({ ...beat, ...patch });
  }

  async function handleSave() {
    await onSave();
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 1800);
  }

  return (
    <article className="overflow-hidden rounded-xl border border-ink-700 bg-ink-800/70">
      {/* Header row: number badge + title (heading) + actions */}
      <header className="flex flex-wrap items-center gap-3 border-b border-ink-700 bg-ink-800 px-5 py-3">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-ink-700 text-xs font-mono text-zinc-300">
          {beat.index}
        </span>
        <input
          value={beat.title}
          onChange={(e) => patch({ title: e.target.value })}
          placeholder="Beat title"
          className="min-w-[14rem] flex-1 rounded border border-transparent bg-transparent px-2 py-1 text-base font-semibold tracking-tight text-zinc-100 outline-none transition-colors hover:border-ink-600 focus:border-accent-500"
        />
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled
            title="Re-emits this beat's HTML — available after the Composition step has been generated."
            className="rounded border border-ink-700 px-2.5 py-1 text-[11px] text-zinc-500 disabled:cursor-not-allowed"
          >
            Run this beat
          </button>
          <button
            type="button"
            disabled
            title="Lint this beat's HTML — available after the Composition step has been generated."
            className="rounded border border-ink-700 px-2.5 py-1 text-[11px] text-zinc-500 disabled:cursor-not-allowed"
          >
            Lint
          </button>
          <button
            type="button"
            onClick={onReset}
            disabled={!dirty || busy}
            className="rounded border border-ink-600 px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-ink-700 disabled:opacity-30"
          >
            Reset
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={!dirty || busy}
            className={`rounded px-3 py-1 text-[11px] font-medium transition-colors ${
              dirty
                ? "bg-accent-500 text-white hover:bg-accent-400"
                : savedFlash
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-ink-700 text-zinc-400"
            } disabled:opacity-50`}
          >
            {busy ? "…" : dirty ? "Save" : savedFlash ? "✓ Saved" : "Saved"}
          </button>
        </div>
      </header>

      <div className="space-y-5 px-5 py-5">
        {/* Timing row */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
          <span>start</span>
          <span className="rounded bg-ink-900 px-2 py-0.5 font-mono text-zinc-300">
            {fmtSec(beat.startSec)}
          </span>
          <span>end</span>
          <span className="rounded bg-ink-900 px-2 py-0.5 font-mono text-zinc-300">
            {fmtSec(beat.endSec)}
          </span>
          <span>duration</span>
          <input
            type="number"
            min={0}
            step={0.1}
            value={beat.durationSec ?? 0}
            onChange={(e) => {
              const v = Number(e.target.value);
              patch({ durationSec: Number.isFinite(v) ? Math.max(0, v) : 0 });
            }}
            className="w-20 rounded border border-ink-600 bg-ink-900 px-2 py-1 font-mono text-zinc-100 outline-none focus:border-accent-500"
          />
          <span>s</span>
          <span className="text-zinc-600">·</span>
          <span className="text-zinc-500">{fmtSec(savedDuration)} on disk</span>
        </div>

        {/* Copy + transition row */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField
            label="Copy (on-screen text)"
            hint="The fragment of script that appears as text in this beat."
          >
            <textarea
              rows={4}
              value={beat.copy}
              onChange={(e) => patch({ copy: e.target.value })}
              className="w-full resize-y rounded-md border border-ink-600 bg-ink-900 px-3 py-2 text-[13px] leading-relaxed text-zinc-100 outline-none transition-colors focus:border-accent-500"
            />
          </FormField>
          <FormField
            label="Transition out"
            hint='e.g. "cut", "crossfade", "wipe right with a 2px copper line".'
          >
            <textarea
              rows={4}
              value={beat.transitionOut}
              onChange={(e) => patch({ transitionOut: e.target.value })}
              className="w-full resize-y rounded-md border border-ink-600 bg-ink-900 px-3 py-2 text-[13px] leading-relaxed text-zinc-100 outline-none transition-colors focus:border-accent-500"
            />
          </FormField>
        </div>

        {/* Visual + motion row */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField
            label="Visual"
            hint="What dominates the canvas? Lighting, density, materials."
          >
            <textarea
              rows={6}
              value={beat.visual}
              onChange={(e) => patch({ visual: e.target.value })}
              className="w-full resize-y rounded-md border border-ink-600 bg-ink-900 px-3 py-2 text-[13px] leading-relaxed text-zinc-100 outline-none transition-colors focus:border-accent-500"
            />
          </FormField>
          <FormField
            label="Motion"
            hint="Animation specifics — easing, timing, entry/exit per element."
          >
            <textarea
              rows={6}
              value={beat.motion}
              onChange={(e) => patch({ motion: e.target.value })}
              className="w-full resize-y rounded-md border border-ink-600 bg-ink-900 px-3 py-2 text-[13px] leading-relaxed text-zinc-100 outline-none transition-colors focus:border-accent-500"
            />
          </FormField>
        </div>

        {/* Pinned assets */}
        <div className="space-y-2">
          <div className="flex items-baseline justify-between">
            <span className="text-[10px] uppercase tracking-[0.18em] text-zinc-500">
              Pinned assets
            </span>
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="rounded border border-dashed border-ink-600 px-2.5 py-1 text-[11px] text-zinc-300 hover:border-accent-500 hover:text-accent-400"
            >
              + Add asset
            </button>
          </div>
          {beat.pinnedAssets.length === 0 ? (
            <p className="rounded-md border border-dashed border-ink-700 px-3 py-3 text-[11px] text-zinc-500">
              No assets pinned for this beat. Click <strong>+ Add asset</strong>{" "}
              to choose from the captures.
            </p>
          ) : (
            <div className="flex flex-wrap gap-3">
              {beat.pinnedAssets.map((path) => (
                <PinnedAsset
                  key={path}
                  slug={slug}
                  path={path}
                  sourceUrl={sourceUrl}
                  onRemove={() => onRemovePinnedAsset(path)}
                />
              ))}
            </div>
          )}
        </div>

        {/* Other fields disclosure */}
        <OtherFieldsNote />
      </div>

      <AssetPicker
        slug={slug}
        open={pickerOpen}
        alreadyPinned={beat.pinnedAssets}
        onPick={onAddPinnedAsset}
        onClose={() => setPickerOpen(false)}
      />
    </article>
  );
}

function FormField({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[10px] uppercase tracking-[0.18em] text-zinc-500">
        {label}
      </span>
      {children}
      {hint && (
        <span className="mt-1 block text-[10px] leading-relaxed text-zinc-500">
          {hint}
        </span>
      )}
    </label>
  );
}

function PinnedAsset({
  slug,
  path,
  sourceUrl,
  onRemove,
}: {
  slug: string;
  path: string;
  sourceUrl: string | null;
  onRemove: () => void;
}) {
  const url = api.fileUrl(slug, path);
  const isImage = /\.(png|jpe?g|webp|gif|avif|svg)$/i.test(path);
  const fileName = path.split("/").pop() ?? path;
  const sourceHost = sourceUrl
    ? safeUrlHost(sourceUrl)
    : extractCaptureHost(path);
  return (
    <div className="group relative w-44 overflow-hidden rounded-md border border-ink-700 bg-ink-900">
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="block focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
        title={path}
      >
        {isImage ? (
          <img
            src={url}
            alt={path}
            loading="lazy"
            className="h-24 w-full bg-black/30 object-contain"
          />
        ) : (
          <div className="flex h-24 w-full items-center justify-center text-[10px] uppercase text-zinc-500">
            {path.split(".").pop() ?? "file"}
          </div>
        )}
        <div className="space-y-0.5 border-t border-ink-700 px-2.5 py-1.5">
          <div
            className="truncate font-mono text-[11px] text-zinc-200"
            title={path}
          >
            {fileName}
          </div>
          {sourceHost && (
            <div className="flex items-center gap-1 text-[10px] text-zinc-500">
              <span aria-hidden>↗</span>
              <span className="truncate">{sourceHost}</span>
            </div>
          )}
        </div>
      </a>
      <button
        type="button"
        onClick={onRemove}
        className="absolute right-1 top-1 hidden rounded bg-ink-900/90 px-1.5 text-[11px] text-zinc-300 hover:text-red-300 group-hover:block"
        title="Unpin (does not delete the file)"
      >
        ×
      </button>
    </div>
  );
}

function OtherFieldsNote() {
  // The form covers every field the parser understands today (title, timing,
  // transition_out, copy, visual, motion, pinnedAssets). If you write extra
  // bullet metadata or custom subsections in the Markdown view, the form
  // can't surface them — flag that explicitly so they aren't lost in a
  // round-trip.
  const [open, setOpen] = useState(false);
  return (
    <details
      open={open}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
      className="rounded-md border border-ink-700 bg-ink-900/40 px-3 py-2 text-[11px] text-zinc-500"
    >
      <summary className="cursor-pointer select-none text-[11px] text-zinc-400">
        Custom fields (read-only here, edit in Markdown view)
      </summary>
      <p className="mt-2 leading-relaxed">
        The form surfaces all standard storyboard fields. If you've added bullet
        metadata or sections beyond <code>start</code>, <code>duration</code>,{" "}
        <code>transition_out</code>, <code>Copy</code>, <code>Visual</code>,{" "}
        <code>Motion</code>, and <code>Pinned assets</code>, switch to the
        Markdown tab — saving from the Form view will drop them.
      </p>
    </details>
  );
}

function safeUrlHost(url: string): string | null {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return null;
  }
}

function extractCaptureHost(rel: string): string | null {
  // captures/<host-slug>/... → return the host slug as a fallback label.
  const m = rel.match(/^captures\/([^/]+)/);
  return m?.[1] ?? null;
}
