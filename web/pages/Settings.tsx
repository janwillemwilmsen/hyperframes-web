import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  api,
  type DoctorJson,
  type EnvSummary,
  type PromptDetail,
  type PromptInfo,
  type PromptKey,
} from "../lib/api";
import { MarkdownEditor } from "../components/MarkdownEditor";
import { formatBytes, formatRelativeTime } from "../lib/format";

type Tab = "prompts" | "env";

export default function Settings() {
  const [tab, setTab] = useState<Tab>("prompts");
  return (
    <div className="mx-auto flex h-full max-w-6xl flex-col px-6 py-6">
      <header className="mb-4 flex items-start justify-between gap-4">
        <div>
          <Link
            to="/"
            className="text-[11px] uppercase tracking-wider text-zinc-500 hover:text-zinc-300"
          >
            « All projects
          </Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">
            Settings
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-zinc-400">
            Edit the prompts Gemini sees on every step, and verify the
            environment dependencies HyperFrames depends on.
          </p>
        </div>
        <div className="flex shrink-0 gap-1 rounded-md border border-ink-700 bg-ink-800 p-1 text-xs">
          {(["prompts", "env"] as Tab[]).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`rounded px-3 py-1.5 ${
                tab === t
                  ? "bg-ink-700 text-zinc-100"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {t === "prompts" ? "Prompts" : "Environment"}
            </button>
          ))}
        </div>
      </header>

      <div className="min-h-0 flex-1">
        {tab === "prompts" ? <PromptsPanel /> : <EnvPanel />}
      </div>
    </div>
  );
}

function PromptsPanel() {
  const [prompts, setPrompts] = useState<PromptInfo[] | null>(null);
  const [activeKey, setActiveKey] = useState<PromptKey | null>(null);
  const [detail, setDetail] = useState<PromptDetail | null>(null);
  const [content, setContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function loadList(preferKey?: PromptKey) {
    try {
      const { prompts } = await api.listPrompts();
      setPrompts(prompts);
      const next =
        preferKey && prompts.some((p) => p.key === preferKey)
          ? preferKey
          : (activeKey && prompts.some((p) => p.key === activeKey)
              ? activeKey
              : prompts[0]?.key ?? null);
      if (next && next !== activeKey) {
        await openPrompt(next);
      } else if (next && !detail) {
        await openPrompt(next);
      }
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function openPrompt(key: PromptKey) {
    setErr(null);
    try {
      const d = await api.readPrompt(key);
      setActiveKey(key);
      setDetail(d);
      setContent(d.content);
      setSavedContent(d.content);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  useEffect(() => {
    void loadList();
  }, []);

  async function save() {
    if (!activeKey) return;
    setBusy(true);
    setErr(null);
    try {
      const d = await api.writePrompt(activeKey, content);
      setDetail(d);
      setSavedContent(d.content);
      await loadList(activeKey);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const dirty = content !== savedContent;

  return (
    <div className="grid h-full min-h-0 gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <aside className="flex min-h-0 flex-col rounded-lg border border-ink-700 bg-ink-800">
        <div className="border-b border-ink-700 px-3 py-2 text-[10px] uppercase tracking-wider text-zinc-500">
          Bundled prompts ({prompts?.length ?? 0})
        </div>
        <ul className="min-h-0 flex-1 overflow-auto py-1">
          {(prompts ?? []).map((p) => {
            const active = activeKey === p.key;
            return (
              <li key={p.key}>
                <button
                  onClick={() => {
                    if (!active && dirty) {
                      if (!confirm("Discard unsaved edits?")) return;
                    }
                    void openPrompt(p.key);
                  }}
                  className={`block w-full px-3 py-2 text-left text-xs ${
                    active
                      ? "bg-ink-700 text-zinc-100"
                      : "text-zinc-400 hover:bg-ink-700/40 hover:text-zinc-200"
                  }`}
                  title={p.file}
                >
                  <span className="block font-mono">{p.label}</span>
                  <span className="mt-0.5 block text-[10px] text-zinc-500">
                    {p.file} · {p.exists ? formatBytes(p.size) : "missing"}
                    {p.mtime && ` · ${formatRelativeTime(p.mtime)}`}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <p className="border-t border-ink-700 p-3 text-[10px] leading-relaxed text-zinc-500">
          Edits land in <code className="text-zinc-400">prompts/</code> at the
          project root. Pipeline steps read from disk on every Gemini call, so
          changes take effect immediately.
        </p>
      </aside>

      <main className="flex min-h-0 flex-col rounded-lg border border-ink-700 bg-ink-800">
        <div className="flex shrink-0 items-center justify-between border-b border-ink-700 px-3 py-2">
          <div className="font-mono text-xs text-zinc-300">
            {detail?.file ?? "—"}
          </div>
          <div className="flex items-center gap-2 text-[11px] text-zinc-500">
            {detail?.mtime
              ? `saved ${formatRelativeTime(detail.mtime)}`
              : "unsaved"}
            <button
              onClick={save}
              disabled={!detail || busy || !dirty || !content.trim()}
              className="rounded-md border border-ink-600 px-3 py-1 text-xs text-zinc-200 hover:bg-ink-700 disabled:opacity-40"
            >
              {busy ? "Saving…" : dirty ? "Save" : "Saved"}
            </button>
          </div>
        </div>
        {err && (
          <div className="m-3 rounded-md border border-err/30 bg-err/10 p-2 text-xs text-red-300">
            {err}
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-auto p-3">
          {detail ? (
            <MarkdownEditor
              value={content}
              onChange={setContent}
              rows={30}
              onSave={save}
            />
          ) : (
            <p className="text-sm text-zinc-500">Select a prompt to edit.</p>
          )}
        </div>
      </main>
    </div>
  );
}

function EnvPanel() {
  const [env, setEnv] = useState<EnvSummary | null>(null);
  const [doctor, setDoctor] = useState<DoctorJson | null>(null);
  const [doctorBusy, setDoctorBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function load() {
    setErr(null);
    try {
      setEnv(await api.envSummary());
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function runDoctor(force: boolean) {
    setDoctorBusy(true);
    try {
      setDoctor(await api.doctor(force));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setDoctorBusy(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="rounded-lg border border-ink-700 bg-ink-800 p-4 text-xs">
        <h2 className="mb-3 text-[10px] uppercase tracking-[0.18em] text-zinc-500">
          Environment
        </h2>
        {err && (
          <p className="mb-3 rounded border border-err/30 bg-err/10 p-2 text-red-300">
            {err}
          </p>
        )}
        {!env ? (
          <p className="text-zinc-500">Loading…</p>
        ) : (
          <dl className="space-y-1.5">
            <Row label="Project root" value={<code>{env.root}</code>} />
            <Row label="Videos dir" value={<code>{env.videosDir}</code>} />
            <Row label="Prompts dir" value={<code>{env.promptsDir}</code>} />
            <Row label="Public port" value={env.port} />
            <Row label="API port (dev)" value={env.apiPort} />
            <Row label="Preview port" value={env.previewPort} />
            <Row
              label="GEMINI_API_KEY"
              value={
                env.geminiConfigured ? (
                  <Badge tone="ok">configured</Badge>
                ) : (
                  <Badge tone="warn">missing</Badge>
                )
              }
            />
            <Row label="Pro model" value={<code>{env.geminiModelPro}</code>} />
            <Row label="Flash model" value={<code>{env.geminiModelFlash}</code>} />
            <Row
              label=".env file"
              value={
                env.envFileExists ? (
                  <Badge tone="ok">present</Badge>
                ) : (
                  <Badge tone="warn">absent</Badge>
                )
              }
            />
            <Row
              label="Secure cookie"
              value={
                env.secureCookie ? (
                  <Badge tone="ok">on (HTTPS)</Badge>
                ) : (
                  <span className="text-zinc-500">off (localhost)</span>
                )
              }
            />
            <Row label="Node" value={<code>{env.node}</code>} />
            <Row label="Platform" value={<code>{env.platform}</code>} />
          </dl>
        )}
      </section>

      <section className="rounded-lg border border-ink-700 bg-ink-800 p-4 text-xs">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[10px] uppercase tracking-[0.18em] text-zinc-500">
            Dependencies
          </h2>
          <button
            onClick={() => load()}
            className="text-[11px] text-zinc-500 hover:text-zinc-200"
          >
            ↻ Probe
          </button>
        </div>
        {!env ? (
          <p className="text-zinc-500">Loading…</p>
        ) : (
          <dl className="space-y-1.5">
            <DepRow label="ffmpeg" probe={env.ffmpeg} />
            <DepRow label="ffprobe" probe={env.ffprobe} />
            <DepRow
              label={env.platform.startsWith("win32") ? "python" : "python3"}
              probe={env.python}
              hint="Required for the Kokoro TTS in the Narration step."
            />
          </dl>
        )}
      </section>

      <section className="rounded-lg border border-ink-700 bg-ink-800 p-4 text-xs lg:col-span-2">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-[10px] uppercase tracking-[0.18em] text-zinc-500">
              hyperframes doctor
            </h2>
            <p className="text-[11px] text-zinc-500">
              Runs <code>npx hyperframes doctor --json</code>. Cached for 5
              minutes.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => runDoctor(false)}
              disabled={doctorBusy}
              className="rounded border border-ink-600 px-2 py-1 text-[11px] text-zinc-300 hover:bg-ink-700 disabled:opacity-40"
            >
              {doctorBusy ? "Running…" : "Run / use cache"}
            </button>
            <button
              onClick={() => runDoctor(true)}
              disabled={doctorBusy}
              className="rounded bg-accent-500 px-2 py-1 text-[11px] font-medium text-white hover:bg-accent-400 disabled:opacity-40"
            >
              Force refresh
            </button>
          </div>
        </div>
        {doctor ? (
          <DoctorView doctor={doctor} />
        ) : (
          <p className="text-zinc-500">Click a button above to probe.</p>
        )}
      </section>
    </div>
  );
}

function DoctorView({ doctor }: { doctor: DoctorJson }) {
  const formatted = useMemo(() => {
    if (doctor.parsed) {
      try {
        return JSON.stringify(doctor.parsed, null, 2);
      } catch {
        /* fall through */
      }
    }
    return doctor.raw;
  }, [doctor]);
  return (
    <>
      <p className="mb-2 text-[10px] text-zinc-500">
        Cached at {new Date(doctor.cachedAt).toLocaleString()} · exit{" "}
        {doctor.exitCode}
      </p>
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded bg-ink-900 px-3 py-2 font-mono text-[11px] text-zinc-300">
        {formatted}
      </pre>
    </>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-ink-700/40 py-1 last:border-b-0">
      <dt className="shrink-0 text-zinc-500">{label}</dt>
      <dd className="min-w-0 truncate text-right text-zinc-200">{value}</dd>
    </div>
  );
}

function DepRow({
  label,
  probe,
  hint,
}: {
  label: string;
  probe: { installed: boolean; version: string | null };
  hint?: string;
}) {
  return (
    <div className="border-b border-ink-700/40 py-1 last:border-b-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-zinc-500">{label}</span>
        {probe.installed ? (
          <span className="truncate text-right font-mono text-[10px] text-emerald-300">
            {probe.version ?? "ok"}
          </span>
        ) : (
          <Badge tone="warn">missing</Badge>
        )}
      </div>
      {hint && <p className="text-[10px] text-zinc-500">{hint}</p>}
    </div>
  );
}

function Badge({
  tone,
  children,
}: {
  tone: "ok" | "warn" | "info";
  children: React.ReactNode;
}) {
  const cls =
    tone === "ok"
      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
      : tone === "warn"
        ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
        : "border-accent-500/40 bg-accent-500/10 text-accent-400";
  return (
    <span className={`rounded border px-1.5 py-0.5 text-[10px] uppercase tracking-wider ${cls}`}>
      {children}
    </span>
  );
}
