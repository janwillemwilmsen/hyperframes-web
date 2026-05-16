import { useEffect, useState } from "react";
import {
  api,
  type CaptureTokens,
  type CtaToken,
  type FontToken,
  type HeadingToken,
  type VisibleText,
} from "../lib/api";

interface Props {
  slug: string;
  /**
   * Capture step bumps this when assets change. We use it as a refetch trigger
   * so a fresh capture rolls in new tokens without a manual reload.
   */
  refreshKey?: number;
}

/**
 * Captured design tokens (fonts, colors, headings, CTAs, visible text)
 * surfaced from the latest capture. Each section is editable; saving writes
 * the change to a per-project override sidecar (captures.overrides.json) so
 * a re-capture won't blow away manual tweaks.
 */
export function TokensPanel({ slug, refreshKey }: Props) {
  const [tokens, setTokens] = useState<CaptureTokens | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setErr(null);
    api
      .getTokens(slug)
      .then(setTokens)
      .catch((e) => setErr((e as Error).message));
  }, [slug, refreshKey]);

  if (err) {
    return (
      <section className="rounded-lg border border-err/30 bg-err/10 p-3 text-xs text-red-300">
        {err}
      </section>
    );
  }
  if (!tokens) {
    return (
      <section className="rounded-lg border border-ink-700 bg-ink-800/60 p-3 text-xs text-zinc-500">
        Loading captured tokens…
      </section>
    );
  }
  if (!tokens.source) {
    return (
      <section className="rounded-lg border border-dashed border-ink-700 bg-ink-800/40 p-4 text-xs text-zinc-500">
        No <code>tokens.json</code> yet — run a capture above and the captured
        fonts, colors, headings, and CTAs will show up here.
      </section>
    );
  }

  return (
    <section className="space-y-3 rounded-lg border border-ink-700 bg-ink-800 p-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-sm font-medium text-zinc-100">Captured tokens</h3>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            Extracted from <code>{tokens.source}/extracted/tokens.json</code>.
            Edits save to <code>captures.overrides.json</code> and survive
            re-captures. Use the <em>↺ Reset</em> button on each section to
            drop overrides.
          </p>
        </div>
      </header>

      <PageMetaSection slug={slug} tokens={tokens} setTokens={setTokens} />
      <FontsSection slug={slug} tokens={tokens} setTokens={setTokens} />
      <ColorsSection slug={slug} tokens={tokens} setTokens={setTokens} />
      <HeadingsSection slug={slug} tokens={tokens} setTokens={setTokens} />
      <CtasSection slug={slug} tokens={tokens} setTokens={setTokens} />
      <VisibleTextSection slug={slug} refreshKey={refreshKey} />
    </section>
  );
}

// ---------------------------------------------------------------------------
// Section helpers
// ---------------------------------------------------------------------------

interface SectionProps {
  slug: string;
  tokens: CaptureTokens;
  setTokens: (t: CaptureTokens) => void;
}

function OverrideBadge({ on }: { on: boolean }) {
  if (!on) return null;
  return (
    <span className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-amber-300">
      Edited
    </span>
  );
}

function SectionHeader({
  title,
  count,
  edited,
  onSave,
  onReset,
  saving,
  dirty,
}: {
  title: string;
  count?: number;
  edited: boolean;
  onSave: () => void;
  onReset: () => void;
  saving: boolean;
  dirty: boolean;
}) {
  return (
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <h4 className="text-[11px] uppercase tracking-[0.18em] text-zinc-400">
          {title}
          {count !== undefined && (
            <span className="ml-1.5 text-zinc-600">({count})</span>
          )}
        </h4>
        <OverrideBadge on={edited} />
      </div>
      <div className="flex gap-2">
        {edited && (
          <button
            onClick={onReset}
            disabled={saving}
            className="rounded border border-ink-600 px-2 py-0.5 text-[11px] text-zinc-400 hover:border-amber-500/60 hover:text-amber-300 disabled:opacity-40"
          >
            ↺ Reset
          </button>
        )}
        <button
          onClick={onSave}
          disabled={!dirty || saving}
          className="rounded bg-accent-500 px-2.5 py-0.5 text-[11px] font-medium text-white hover:bg-accent-400 disabled:opacity-40"
        >
          {saving ? "Saving…" : dirty ? "Save" : "Saved"}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page meta (title + description)
// ---------------------------------------------------------------------------

function PageMetaSection({ slug, tokens, setTokens }: SectionProps) {
  const [title, setTitle] = useState(tokens.title);
  const [desc, setDesc] = useState(tokens.description);
  const [saving, setSaving] = useState(false);
  useEffect(() => setTitle(tokens.title), [tokens.title]);
  useEffect(() => setDesc(tokens.description), [tokens.description]);
  const dirty = title !== tokens.title || desc !== tokens.description;
  const edited = tokens.hasOverrides.title || tokens.hasOverrides.description;
  async function save() {
    setSaving(true);
    try {
      const next = await api.updateTokens(slug, {
        title: title === tokens.title ? undefined : title,
        description: desc === tokens.description ? undefined : desc,
      });
      setTokens(next);
    } finally {
      setSaving(false);
    }
  }
  async function reset() {
    setSaving(true);
    try {
      const next = await api.updateTokens(slug, {
        ...(tokens.hasOverrides.title ? { title: null } : {}),
        ...(tokens.hasOverrides.description ? { description: null } : {}),
      });
      setTokens(next);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="rounded border border-ink-700 bg-ink-900 p-3">
      <SectionHeader
        title="Page meta"
        edited={edited}
        onSave={save}
        onReset={reset}
        saving={saving}
        dirty={dirty}
      />
      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
        <label className="text-[10px] uppercase tracking-wider text-zinc-500">
          Title
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="mt-1 w-full rounded border border-ink-600 bg-ink-900 px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-accent-500"
          />
        </label>
        <label className="text-[10px] uppercase tracking-wider text-zinc-500">
          Description
          <input
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            placeholder="Meta description (often empty)"
            className="mt-1 w-full rounded border border-ink-600 bg-ink-900 px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-accent-500"
          />
        </label>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Fonts
// ---------------------------------------------------------------------------

function FontsSection({ slug, tokens, setTokens }: SectionProps) {
  const [draft, setDraft] = useState<FontToken[]>(tokens.fonts);
  const [saving, setSaving] = useState(false);
  useEffect(() => setDraft(tokens.fonts), [tokens.fonts]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(tokens.fonts);

  function update(i: number, patch: Partial<FontToken>) {
    setDraft((d) => d.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  }
  function remove(i: number) {
    setDraft((d) => d.filter((_, j) => j !== i));
  }
  function add() {
    setDraft((d) => [...d, { family: "", weights: [400], variable: false }]);
  }
  async function save() {
    setSaving(true);
    try {
      const next = await api.updateTokens(slug, { fonts: draft });
      setTokens(next);
    } finally {
      setSaving(false);
    }
  }
  async function reset() {
    setSaving(true);
    try {
      const next = await api.updateTokens(slug, { fonts: null });
      setTokens(next);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="rounded border border-ink-700 bg-ink-900 p-3">
      <SectionHeader
        title="Fonts"
        count={draft.length}
        edited={tokens.hasOverrides.fonts}
        onSave={save}
        onReset={reset}
        saving={saving}
        dirty={dirty}
      />
      <div className="space-y-2">
        {draft.map((f, i) => (
          <div
            key={i}
            className="grid grid-cols-1 items-center gap-2 md:grid-cols-[1fr,1fr,auto,auto]"
          >
            <input
              value={f.family}
              onChange={(e) => update(i, { family: e.target.value })}
              placeholder="Family (e.g. Inter)"
              className="rounded border border-ink-600 bg-ink-900 px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-accent-500"
            />
            <input
              value={f.weights.join(", ")}
              onChange={(e) =>
                update(i, {
                  weights: e.target.value
                    .split(/[,\s]+/)
                    .map((w) => Number(w))
                    .filter((w) => Number.isInteger(w) && w >= 100 && w <= 900),
                })
              }
              placeholder="Weights (e.g. 400, 700)"
              className="rounded border border-ink-600 bg-ink-900 px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-accent-500"
            />
            <label className="flex items-center gap-1.5 text-[11px] text-zinc-400">
              <input
                type="checkbox"
                checked={f.variable}
                onChange={(e) => update(i, { variable: e.target.checked })}
              />
              variable
            </label>
            <button
              onClick={() => remove(i)}
              className="rounded border border-ink-600 px-2 py-0.5 text-[11px] text-zinc-400 hover:border-err/40 hover:text-red-300"
            >
              Remove
            </button>
          </div>
        ))}
        {draft.length === 0 && (
          <p className="text-[11px] italic text-zinc-500">
            No fonts captured. Add one above.
          </p>
        )}
        <button
          onClick={add}
          className="text-[11px] text-zinc-400 hover:text-zinc-200"
        >
          + Add font
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Colors
// ---------------------------------------------------------------------------

function ColorsSection({ slug, tokens, setTokens }: SectionProps) {
  const [draft, setDraft] = useState<string[]>(tokens.colors);
  const [saving, setSaving] = useState(false);
  useEffect(() => setDraft(tokens.colors), [tokens.colors]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(tokens.colors);

  function update(i: number, value: string) {
    setDraft((d) => d.map((c, j) => (j === i ? value : c)));
  }
  function remove(i: number) {
    setDraft((d) => d.filter((_, j) => j !== i));
  }
  function add() {
    setDraft((d) => [...d, "#000000"]);
  }
  async function save() {
    setSaving(true);
    try {
      const next = await api.updateTokens(slug, { colors: draft });
      setTokens(next);
    } finally {
      setSaving(false);
    }
  }
  async function reset() {
    setSaving(true);
    try {
      const next = await api.updateTokens(slug, { colors: null });
      setTokens(next);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="rounded border border-ink-700 bg-ink-900 p-3">
      <SectionHeader
        title="Colors"
        count={draft.length}
        edited={tokens.hasOverrides.colors}
        onSave={save}
        onReset={reset}
        saving={saving}
        dirty={dirty}
      />
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {draft.map((c, i) => (
          <div
            key={i}
            className="flex items-center gap-2 rounded border border-ink-700 bg-ink-800 p-1.5"
          >
            <span
              className="h-6 w-6 shrink-0 rounded border border-ink-600"
              style={{ backgroundColor: c }}
              title={c}
            />
            <input
              value={c}
              onChange={(e) => update(i, e.target.value)}
              className="w-full bg-transparent font-mono text-[11px] uppercase text-zinc-200 outline-none"
            />
            <button
              onClick={() => remove(i)}
              title="Remove"
              className="text-[12px] text-zinc-500 hover:text-red-300"
            >
              ✕
            </button>
          </div>
        ))}
        <button
          onClick={add}
          className="rounded border border-dashed border-ink-600 p-1.5 text-[11px] text-zinc-400 hover:border-accent-500/60 hover:text-zinc-200"
        >
          + Add color
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Headings
// ---------------------------------------------------------------------------

function HeadingsSection({ slug, tokens, setTokens }: SectionProps) {
  const [draft, setDraft] = useState<HeadingToken[]>(tokens.headings);
  const [saving, setSaving] = useState(false);
  useEffect(() => setDraft(tokens.headings), [tokens.headings]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(tokens.headings);

  function update(i: number, patch: Partial<HeadingToken>) {
    setDraft((d) => d.map((h, j) => (j === i ? { ...h, ...patch } : h)));
  }
  function remove(i: number) {
    setDraft((d) => d.filter((_, j) => j !== i));
  }
  function add() {
    setDraft((d) => [
      ...d,
      { level: 2, text: "", fontSize: "", fontWeight: "", color: "" },
    ]);
  }
  async function save() {
    setSaving(true);
    try {
      const next = await api.updateTokens(slug, { headings: draft });
      setTokens(next);
    } finally {
      setSaving(false);
    }
  }
  async function reset() {
    setSaving(true);
    try {
      const next = await api.updateTokens(slug, { headings: null });
      setTokens(next);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="rounded border border-ink-700 bg-ink-900 p-3">
      <SectionHeader
        title="Headings"
        count={draft.length}
        edited={tokens.hasOverrides.headings}
        onSave={save}
        onReset={reset}
        saving={saving}
        dirty={dirty}
      />
      <div className="space-y-2">
        {draft.map((h, i) => (
          <div
            key={i}
            className="grid grid-cols-2 items-center gap-2 md:grid-cols-[60px,1fr,80px,80px,80px,auto]"
          >
            <select
              value={h.level}
              onChange={(e) => update(i, { level: Number(e.target.value) })}
              className="rounded border border-ink-600 bg-ink-900 px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-accent-500"
            >
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  H{n}
                </option>
              ))}
            </select>
            <input
              value={h.text}
              onChange={(e) => update(i, { text: e.target.value })}
              placeholder="Heading text"
              className="col-span-2 rounded border border-ink-600 bg-ink-900 px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-accent-500 md:col-span-1"
            />
            <input
              value={h.fontSize}
              onChange={(e) => update(i, { fontSize: e.target.value })}
              placeholder="size"
              className="rounded border border-ink-600 bg-ink-900 px-2 py-1.5 text-[11px] font-mono text-zinc-300 outline-none focus:border-accent-500"
            />
            <input
              value={h.fontWeight}
              onChange={(e) => update(i, { fontWeight: e.target.value })}
              placeholder="weight"
              className="rounded border border-ink-600 bg-ink-900 px-2 py-1.5 text-[11px] font-mono text-zinc-300 outline-none focus:border-accent-500"
            />
            <div className="flex items-center gap-1">
              <span
                className="h-6 w-6 shrink-0 rounded border border-ink-600"
                style={{ backgroundColor: h.color || "transparent" }}
              />
              <input
                value={h.color}
                onChange={(e) => update(i, { color: e.target.value })}
                placeholder="#color"
                className="w-full rounded border border-ink-600 bg-ink-900 px-2 py-1.5 text-[11px] font-mono uppercase text-zinc-300 outline-none focus:border-accent-500"
              />
            </div>
            <button
              onClick={() => remove(i)}
              className="rounded border border-ink-600 px-2 py-0.5 text-[11px] text-zinc-400 hover:border-err/40 hover:text-red-300"
            >
              Remove
            </button>
          </div>
        ))}
        {draft.length === 0 && (
          <p className="text-[11px] italic text-zinc-500">
            No headings captured.
          </p>
        )}
        <button
          onClick={add}
          className="text-[11px] text-zinc-400 hover:text-zinc-200"
        >
          + Add heading
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// CTAs
// ---------------------------------------------------------------------------

function CtasSection({ slug, tokens, setTokens }: SectionProps) {
  const [draft, setDraft] = useState<CtaToken[]>(tokens.ctas);
  const [saving, setSaving] = useState(false);
  useEffect(() => setDraft(tokens.ctas), [tokens.ctas]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(tokens.ctas);

  function update(i: number, patch: Partial<CtaToken>) {
    setDraft((d) => d.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  }
  function remove(i: number) {
    setDraft((d) => d.filter((_, j) => j !== i));
  }
  function add() {
    setDraft((d) => [...d, { text: "", href: "" }]);
  }
  async function save() {
    setSaving(true);
    try {
      const next = await api.updateTokens(slug, { ctas: draft });
      setTokens(next);
    } finally {
      setSaving(false);
    }
  }
  async function reset() {
    setSaving(true);
    try {
      const next = await api.updateTokens(slug, { ctas: null });
      setTokens(next);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="rounded border border-ink-700 bg-ink-900 p-3">
      <SectionHeader
        title="CTAs"
        count={draft.length}
        edited={tokens.hasOverrides.ctas}
        onSave={save}
        onReset={reset}
        saving={saving}
        dirty={dirty}
      />
      <div className="space-y-2">
        {draft.map((c, i) => (
          <div
            key={i}
            className="grid grid-cols-1 items-center gap-2 md:grid-cols-[1fr,2fr,auto]"
          >
            <input
              value={c.text}
              onChange={(e) => update(i, { text: e.target.value })}
              placeholder="Button text"
              className="rounded border border-ink-600 bg-ink-900 px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-accent-500"
            />
            <input
              value={c.href}
              onChange={(e) => update(i, { href: e.target.value })}
              placeholder="https://…"
              className="rounded border border-ink-600 bg-ink-900 px-2 py-1.5 text-sm font-mono text-zinc-200 outline-none focus:border-accent-500"
            />
            <button
              onClick={() => remove(i)}
              className="rounded border border-ink-600 px-2 py-0.5 text-[11px] text-zinc-400 hover:border-err/40 hover:text-red-300"
            >
              Remove
            </button>
          </div>
        ))}
        {draft.length === 0 && (
          <p className="text-[11px] italic text-zinc-500">No CTAs captured.</p>
        )}
        <button
          onClick={add}
          className="text-[11px] text-zinc-400 hover:text-zinc-200"
        >
          + Add CTA
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Visible text (read-only excerpt)
// ---------------------------------------------------------------------------

function VisibleTextSection({
  slug,
  refreshKey,
}: {
  slug: string;
  refreshKey?: number;
}) {
  const [data, setData] = useState<VisibleText | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    api
      .getVisibleText(slug)
      .then(setData)
      .catch(() => {});
  }, [slug, refreshKey]);

  if (!data || !data.source) return null;
  const lineCount = data.text ? data.text.split("\n").length : 0;
  return (
    <details
      open={open}
      onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}
      className="rounded border border-ink-700 bg-ink-900 p-3"
    >
      <summary className="flex cursor-pointer items-center justify-between gap-2 text-[11px] uppercase tracking-[0.18em] text-zinc-400">
        <span>
          Visible text{" "}
          <span className="text-zinc-600">
            ({lineCount} lines · {(data.bytes / 1024).toFixed(1)} KB
            {data.truncated && " · truncated"})
          </span>
        </span>
        <span className="text-[11px] normal-case tracking-normal text-zinc-500">
          {open ? "Hide" : "Show"}
        </span>
      </summary>
      <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-all rounded bg-ink-800 p-2 font-mono text-[11px] leading-relaxed text-zinc-300">
        {data.text}
      </pre>
      <p className="mt-1 text-[10px] text-zinc-500">
        Read-only — generated by the capture step. Use the source page if you
        need to modify the text content.
      </p>
    </details>
  );
}
