import { useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  type NarrationFile,
  type TranscribeSnapshot,
  type Transcript,
  type TtsEngine,
  type TtsSnapshot,
  type Voice,
} from "../lib/api";
import { StepHeader } from "../components/StepHeader";
import { formatBytes, formatRelativeTime } from "../lib/format";

interface Props {
  slug: string;
  onArtifactsChanged: () => Promise<void> | void;
}

export function Narration({ slug, onArtifactsChanged }: Props) {
  const [voices, setVoices] = useState<Voice[] | null>(null);
  const [voicesErr, setVoicesErr] = useState<string | null>(null);
  const [snap, setSnap] = useState<TtsSnapshot | null>(null);
  const [files, setFiles] = useState<NarrationFile[] | null>(null);

  const [text, setText] = useState("");
  const [engine, setEngine] = useState<TtsEngine>("kokoro");
  const [voice, setVoice] = useState("");
  const [speed, setSpeed] = useState(1.0);
  // Edge rate as a percent integer; converted to "+0%" form before sending.
  const [ratePct, setRatePct] = useState(0);
  const [fileName, setFileName] = useState("narration.wav");
  const [err, setErr] = useState<string | null>(null);

  // Load script (pre-fill) + status + existing files. Voices come from a
  // separate effect because they refetch when the engine changes.
  useEffect(() => {
    setErr(null);
    api
      .readDoc(slug, "script")
      .then((doc) => {
        if (doc.exists && doc.content.trim()) {
          setText(stripScriptMarkdown(doc.content));
        }
      })
      .catch(() => {});
    api.ttsStatus(slug).then(setSnap).catch(() => {});
    api
      .listNarration(slug)
      .then(({ files }) => setFiles(files))
      .catch(() => setFiles([]));
  }, [slug]);

  // Voices: refetch when engine changes. Reset the selected voice so it never
  // points at a Kokoro id while Edge is active (or vice versa).
  useEffect(() => {
    setVoicesErr(null);
    setVoices(null);
    setVoice("");
    api
      .ttsVoices(slug, engine)
      .then(({ voices }) => setVoices(voices))
      .catch((e) => {
        setVoicesErr((e as Error).message);
        setVoices([]);
      });
  }, [slug, engine]);

  // Live SSE for TTS state.
  useEffect(() => {
    const es = new EventSource(api.ttsStreamUrl(slug));
    es.addEventListener("status", (e) => {
      try {
        const s = JSON.parse((e as MessageEvent).data) as TtsSnapshot;
        setSnap(s);
        if (s.status === "done" || s.status === "error" || s.status === "cancelled") {
          api
            .listNarration(slug)
            .then(({ files }) => setFiles(files))
            .catch(() => {});
          void onArtifactsChanged();
        }
      } catch {
        /* ignore */
      }
    });
    es.addEventListener("log", (e) => {
      const line = (e as MessageEvent).data;
      setSnap((prev) =>
        prev ? { ...prev, log: [...prev.log, line] } : prev,
      );
    });
    return () => es.close();
  }, [slug, onArtifactsChanged]);

  const grouped = useMemo(() => {
    if (!voices) return new Map<string, Voice[]>();
    const m = new Map<string, Voice[]>();
    for (const v of voices) {
      const list = m.get(v.language) ?? [];
      list.push(v);
      m.set(v.language, list);
    }
    return m;
  }, [voices]);

  const running = snap?.status === "running";
  const stepDone = (files?.some((f) => f.fileName === "narration.wav")) ?? false;

  async function start() {
    setErr(null);
    if (!text.trim()) {
      setErr("Enter narration text first.");
      return;
    }
    try {
      const next = await api.ttsStart(slug, {
        text: text.trim(),
        voice: voice || undefined,
        // Engine-specific knobs — the server ignores the one it doesn't use.
        speed: engine === "kokoro" ? speed : undefined,
        rate:
          engine === "edge"
            ? `${ratePct >= 0 ? "+" : ""}${ratePct}%`
            : undefined,
        fileName: fileName.trim(),
        engine,
      });
      setSnap(next);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function cancel() {
    try {
      const next = await api.ttsCancel(slug);
      setSnap(next);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function deleteFile(name: string) {
    if (!confirm(`Delete ${name}?`)) return;
    try {
      const r = await api.deleteNarration(slug, name);
      if ("ok" in r && !r.ok) throw new Error(r.error);
      const { files } = await api.listNarration(slug);
      setFiles(files);
      await onArtifactsChanged();
    } catch (e) {
      alert((e as Error).message);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-8">
      <StepHeader
        stepNumber={6}
        title="Narration"
        subtitle="Generate voiceover with the Kokoro on-device TTS bundled in the HyperFrames CLI. Pre-filled from SCRIPT.md — edit it for the voiceover-friendly version (no headers, sentence punctuation)."
        done={stepDone}
        actions={
          <>
            {running ? (
              <button
                onClick={cancel}
                className="rounded-md border border-ink-600 px-3 py-1.5 text-sm text-zinc-300 hover:border-err/40 hover:text-red-300"
              >
                Cancel
              </button>
            ) : (
              <button
                onClick={start}
                disabled={!text.trim()}
                className="rounded-md bg-accent-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-400 disabled:opacity-40"
              >
                Generate narration
              </button>
            )}
          </>
        }
      />

      {err && (
        <div className="rounded-md border border-err/30 bg-err/10 p-3 text-xs text-red-300">
          {err}
        </div>
      )}

      <section className="rounded-lg border border-ink-700 bg-ink-800 p-4">
        <label className="mb-2 block text-[10px] uppercase tracking-wider text-zinc-500">
          Text
        </label>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={10}
          spellCheck
          placeholder="Narration text. Plain prose with sentence punctuation. The reader pauses on commas, ellipses, and full stops."
          className="w-full resize-y rounded border border-ink-600 bg-ink-900 px-3 py-2 text-sm leading-relaxed text-zinc-100 outline-none focus:border-accent-500"
        />
        <div className="mt-1 flex items-baseline justify-between text-[10px] text-zinc-500">
          <span>
            {text.split(/\s+/).filter(Boolean).length} words ·{" "}
            ~{wordsPerMinuteEstimate(text)}s @ 140 wpm
          </span>
          <button
            type="button"
            onClick={() =>
              api.readDoc(slug, "script").then((d) => setText(stripScriptMarkdown(d.content || "")))
            }
            className="text-zinc-400 hover:text-zinc-200"
          >
            ↻ Reset to SCRIPT.md
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-4">
          <div>
            <label className="mb-1 block text-[10px] uppercase tracking-wider text-zinc-500">
              Engine
            </label>
            <select
              value={engine}
              onChange={(e) => setEngine(e.target.value as TtsEngine)}
              disabled={running}
              className="w-full rounded border border-ink-600 bg-ink-900 px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-accent-500"
            >
              <option value="kokoro">Kokoro (local)</option>
              <option value="edge">Microsoft Edge (online)</option>
            </select>
            <p className="mt-1 text-[10px] text-zinc-500">
              {engine === "edge"
                ? "Uses Microsoft's online TTS. Hundreds of voices, requires network."
                : "Local on-device TTS. No network needed."}
            </p>
          </div>

          <div>
            <label className="mb-1 block text-[10px] uppercase tracking-wider text-zinc-500">
              Voice
            </label>
            <select
              value={voice}
              onChange={(e) => setVoice(e.target.value)}
              disabled={running || !voices}
              className="w-full rounded border border-ink-600 bg-ink-900 px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-accent-500"
            >
              <option value="">
                {voices === null ? "Loading…" : `Default (${voices?.[0]?.id ?? "—"})`}
              </option>
              {[...grouped.entries()].map(([lang, list]) => (
                <optgroup key={lang} label={lang}>
                  {list.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.id} ({v.gender})
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            {voicesErr && (
              <p className="mt-1 text-[10px] text-amber-300">{voicesErr}</p>
            )}
          </div>

          {engine === "kokoro" ? (
            <div>
              <label className="mb-1 block text-[10px] uppercase tracking-wider text-zinc-500">
                Speed: {speed.toFixed(2)}×
              </label>
              <input
                type="range"
                min={0.5}
                max={1.5}
                step={0.05}
                value={speed}
                disabled={running}
                onChange={(e) => setSpeed(Number(e.target.value))}
                className="w-full accent-accent-500"
              />
              <div className="flex justify-between text-[10px] text-zinc-500">
                <span>0.5×</span>
                <span>1.0×</span>
                <span>1.5×</span>
              </div>
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-[10px] uppercase tracking-wider text-zinc-500">
                Rate: {ratePct >= 0 ? "+" : ""}{ratePct}%
              </label>
              <input
                type="range"
                min={-50}
                max={50}
                step={5}
                value={ratePct}
                disabled={running}
                onChange={(e) => setRatePct(Number(e.target.value))}
                className="w-full accent-accent-500"
              />
              <div className="flex justify-between text-[10px] text-zinc-500">
                <span>-50%</span>
                <span>0%</span>
                <span>+50%</span>
              </div>
            </div>
          )}

          <div>
            <label className="mb-1 block text-[10px] uppercase tracking-wider text-zinc-500">
              Output filename
            </label>
            <input
              type="text"
              value={fileName}
              onChange={(e) => setFileName(e.target.value)}
              disabled={running}
              placeholder="narration.wav"
              className="w-full rounded border border-ink-600 bg-ink-900 px-2 py-1.5 font-mono text-sm text-zinc-100 outline-none focus:border-accent-500"
            />
            <p className="mt-1 text-[10px] text-zinc-500">
              <code>narration.wav</code> is the canonical name the
              composition step expects.
            </p>
          </div>
        </div>
      </section>

      <CurrentRun snap={snap} />

      <NarrationList
        slug={slug}
        files={files}
        onDelete={deleteFile}
        onRefresh={() =>
          api.listNarration(slug).then(({ files }) => setFiles(files))
        }
      />

      <TranscribePanel
        slug={slug}
        hasNarration={
          (files?.some((f) => f.fileName === "narration.wav")) ?? false
        }
      />
    </div>
  );
}

function CurrentRun({ snap }: { snap: TtsSnapshot | null }) {
  const logRef = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [snap?.log.length]);
  if (!snap) return null;
  const dot =
    snap.status === "running"
      ? "bg-amber-400 animate-pulse"
      : snap.status === "done"
        ? "bg-emerald-400"
        : snap.status === "error"
          ? "bg-red-400"
          : snap.status === "cancelled"
            ? "bg-zinc-500"
            : "bg-zinc-600";
  return (
    <section className="rounded-lg border border-ink-700 bg-ink-800 p-4">
      <div className="mb-2 flex items-center gap-2 text-xs text-zinc-400">
        <span className={`h-2 w-2 rounded-full ${dot}`} />
        <span className="text-zinc-300 capitalize">{snap.status}</span>
        {snap.startedAt && <span>· started {formatRelativeTime(snap.startedAt)}</span>}
        {snap.endedAt && snap.status !== "running" && (
          <span>· finished {formatRelativeTime(snap.endedAt)}</span>
        )}
        {snap.output?.durationSec && (
          <span>
            · <span className="text-emerald-300">{snap.output.durationSec.toFixed(2)}s</span>
          </span>
        )}
      </div>
      {snap.error && (
        <p className="rounded border border-err/30 bg-err/10 p-2 text-xs text-red-300">
          {snap.error}
        </p>
      )}
      {snap.log.length > 0 && (
        <details open={snap.status === "running" || snap.status === "error"}>
          <summary className="cursor-pointer text-[10px] uppercase tracking-wider text-zinc-500">
            Log ({snap.log.length})
          </summary>
          <pre
            ref={logRef}
            className="mt-1 max-h-56 overflow-auto whitespace-pre-wrap break-all rounded bg-ink-900 px-3 py-2 font-mono text-[11px] text-zinc-300"
          >
            {snap.log.join("\n")}
          </pre>
        </details>
      )}
    </section>
  );
}

function NarrationList({
  slug,
  files,
  onDelete,
  onRefresh,
}: {
  slug: string;
  files: NarrationFile[] | null;
  onDelete: (name: string) => void;
  onRefresh: () => Promise<void>;
}) {
  if (!files) return <p className="text-sm text-zinc-500">Loading audio files…</p>;
  if (files.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-ink-600 p-6 text-center text-sm text-zinc-500">
        No narration files yet. Generate one above.
      </p>
    );
  }
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[10px] uppercase tracking-[0.18em] text-zinc-500">
          Audio files in this project ({files.length})
        </h3>
        <button
          onClick={onRefresh}
          className="text-[11px] text-zinc-500 hover:text-zinc-200"
        >
          ↻ Refresh
        </button>
      </div>
      <div className="space-y-3">
        {files.map((f) => (
          <article
            key={f.fileName}
            className="rounded-lg border border-ink-700 bg-ink-800 p-3"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-mono text-sm text-zinc-100">
                    {f.fileName}
                  </span>
                  {f.fileName === "narration.wav" && (
                    <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-emerald-300">
                      Canonical
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-[11px] text-zinc-500">
                  {f.durationSec ? `${f.durationSec.toFixed(2)}s` : "duration unknown"} ·{" "}
                  {formatBytes(f.sizeBytes)} · updated{" "}
                  {formatRelativeTime(f.mtime)}
                </div>
              </div>
              <div className="flex shrink-0 gap-2">
                <a
                  href={api.fileUrl(slug, f.path)}
                  target="_blank"
                  rel="noreferrer"
                  download
                  className="rounded border border-ink-600 px-2 py-1 text-[11px] text-zinc-300 hover:bg-ink-700"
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
            <audio
              controls
              src={api.fileUrl(slug, f.path)}
              className="mt-3 h-9 w-full"
            />
          </article>
        ))}
      </div>
    </section>
  );
}

function TranscribePanel({
  slug,
  hasNarration,
}: {
  slug: string;
  hasNarration: boolean;
}) {
  const [snap, setSnap] = useState<TranscribeSnapshot | null>(null);
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  // tiny is the smallest model with multilingual support (~75 MB on first
  // download). For Dutch/English/etc. narration, pair with --language.
  const [model, setModel] = useState("tiny");
  const [language, setLanguage] = useState("nl");
  const [err, setErr] = useState<string | null>(null);
  const [showWords, setShowWords] = useState(false);
  const logRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    api.transcribeStatus(slug).then(setSnap).catch(() => {});
    api
      .readTranscript(slug)
      .then((r) => setTranscript(r.exists ? r.transcript ?? null : null))
      .catch(() => {});
  }, [slug]);

  useEffect(() => {
    const es = new EventSource(api.transcribeStreamUrl(slug));
    es.addEventListener("status", (e) => {
      try {
        const next = JSON.parse((e as MessageEvent).data) as TranscribeSnapshot;
        setSnap(next);
        if (next.status === "done") {
          api
            .readTranscript(slug)
            .then((r) => setTranscript(r.exists ? r.transcript ?? null : null))
            .catch(() => {});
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
  }, [slug]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [snap?.log.length]);

  const running = snap?.status === "running";

  async function start() {
    setErr(null);
    try {
      const next = await api.transcribeStart(slug, {
        audioFile: "narration.wav",
        model: model || undefined,
        language: language.trim() || undefined,
      });
      setSnap(next);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function cancel() {
    try {
      const next = await api.transcribeCancel(slug);
      setSnap(next);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function removeTranscript() {
    if (!confirm("Delete transcript.json?")) return;
    try {
      await api.deleteTranscript(slug);
      setTranscript(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const dot =
    snap?.status === "running"
      ? "bg-amber-400 animate-pulse"
      : snap?.status === "done"
        ? "bg-emerald-400"
        : snap?.status === "error"
          ? "bg-red-400"
          : snap?.status === "cancelled"
            ? "bg-zinc-500"
            : "bg-zinc-600";

  return (
    <section className="rounded-lg border border-ink-700 bg-ink-800 p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-medium text-zinc-100">
            Transcript (word-level timing)
          </h3>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            Runs whisper.cpp on <code>narration.wav</code> and writes{" "}
            <code>transcript.json</code>. Use it to re-time the storyboard or
            script against the actual voiceover.
          </p>
        </div>
        {running ? (
          <button
            onClick={cancel}
            className="rounded-md border border-ink-600 px-3 py-1.5 text-xs text-zinc-300 hover:border-err/40 hover:text-red-300"
          >
            Cancel
          </button>
        ) : (
          <button
            onClick={start}
            disabled={!hasNarration}
            title={hasNarration ? undefined : "Generate narration.wav first"}
            className="rounded-md bg-accent-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-400 disabled:opacity-40"
          >
            {transcript ? "Re-transcribe" : "Transcribe"}
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div>
          <label className="mb-1 block text-[10px] uppercase tracking-wider text-zinc-500">
            Whisper model
          </label>
          <select
            value={model}
            onChange={(e) => setModel(e.target.value)}
            disabled={running}
            className="w-full rounded border border-ink-600 bg-ink-900 px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-accent-500"
          >
            <optgroup label="Multilingual (incl. Dutch)">
              <option value="tiny">tiny (~75 MB · default · smallest)</option>
              <option value="base">base (~150 MB)</option>
              <option value="small">small (~470 MB)</option>
              <option value="medium">medium (~1.5 GB)</option>
              <option value="large-v3">large-v3 (~3 GB · best quality)</option>
            </optgroup>
            <optgroup label="English-only (smaller, faster)">
              <option value="tiny.en">tiny.en</option>
              <option value="base.en">base.en</option>
              <option value="small.en">small.en</option>
              <option value="medium.en">medium.en</option>
            </optgroup>
          </select>
          <p className="mt-1 text-[10px] text-zinc-500">
            First run downloads the model. Models without <code>.en</code>{" "}
            handle Dutch + every other language whisper supports.
          </p>
        </div>

        <div>
          <label className="mb-1 block text-[10px] uppercase tracking-wider text-zinc-500">
            Language (optional)
          </label>
          <input
            type="text"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            disabled={running}
            placeholder="e.g. en, nl, de — leave blank to auto-detect"
            className="w-full rounded border border-ink-600 bg-ink-900 px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-accent-500"
          />
          <p className="mt-1 text-[10px] text-zinc-500">
            Set this when using a multilingual model with non-English audio
            (e.g. <code>nl</code> for Dutch narration).
          </p>
        </div>
      </div>

      {err && (
        <div className="mt-3 rounded-md border border-err/30 bg-err/10 p-3 text-xs text-red-300">
          {err}
        </div>
      )}

      {snap && (
        <div className="mt-3 rounded border border-ink-700 bg-ink-900 p-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
            <span className={`h-2 w-2 rounded-full ${dot}`} />
            <span className="capitalize text-zinc-300">{snap.status}</span>
            {snap.startedAt && (
              <span>· started {formatRelativeTime(snap.startedAt)}</span>
            )}
            {snap.endedAt && snap.status !== "running" && (
              <span>· finished {formatRelativeTime(snap.endedAt)}</span>
            )}
            {snap.output?.wordCount != null && (
              <span>
                · <span className="text-emerald-300">{snap.output.wordCount}</span>{" "}
                words
              </span>
            )}
          </div>
          {snap.error && (
            <p className="mt-2 rounded border border-err/30 bg-err/10 p-2 text-xs text-red-300">
              {snap.error}
            </p>
          )}
          {snap.log.length > 0 && (
            <details open={snap.status === "running" || snap.status === "error"}>
              <summary className="mt-2 cursor-pointer text-[10px] uppercase tracking-wider text-zinc-500">
                Log ({snap.log.length})
              </summary>
              <pre
                ref={logRef}
                className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded bg-ink-900 px-3 py-2 font-mono text-[11px] text-zinc-300"
              >
                {snap.log.join("\n")}
              </pre>
            </details>
          )}
        </div>
      )}

      {transcript && (
        <div className="mt-3 rounded border border-ink-700 bg-ink-900 p-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-300">
              <code className="text-emerald-300">transcript.json</code>{" "}
              <span className="text-zinc-500">
                · {transcript.words.length} words ·{" "}
                {transcript.durationSec.toFixed(2)}s span
              </span>
            </span>
            <div className="flex gap-2">
              <button
                onClick={() => setShowWords((v) => !v)}
                className="text-[11px] text-zinc-400 hover:text-zinc-200"
              >
                {showWords ? "Hide words" : "Show words"}
              </button>
              <a
                href={api.fileUrl(slug, "transcript.json")}
                target="_blank"
                rel="noreferrer"
                className="text-[11px] text-zinc-400 hover:text-zinc-200"
              >
                Open JSON ↗
              </a>
              <button
                onClick={removeTranscript}
                className="text-[11px] text-zinc-400 hover:text-red-300"
              >
                Delete
              </button>
            </div>
          </div>
          {showWords && (
            <div className="mt-2 max-h-40 overflow-auto rounded bg-ink-800 p-2 font-mono text-[11px] leading-relaxed text-zinc-300">
              {transcript.words.map((w, i) => (
                <span key={i} title={`${w.start.toFixed(2)}s – ${w.end.toFixed(2)}s`}>
                  {w.text}{" "}
                </span>
              ))}
            </div>
          )}
          <p className="mt-2 text-[10px] text-zinc-500">
            Apply transcript timings on the Storyboard or Script step — the
            Apply panel re-times sections to match the actual voiceover.
          </p>
        </div>
      )}
    </section>
  );
}

/**
 * Strip headers, bullet metadata, and the "Notes for narration" trailer so the
 * pre-filled text reads as voiceover prose.
 */
function stripScriptMarkdown(md: string): string {
  if (!md) return "";
  const lines = md.split(/\r?\n/);
  const out: string[] = [];
  let inNotes = false;
  for (const raw of lines) {
    const line = raw.replace(/\r$/, "");
    if (/^#+\s*Notes/i.test(line)) {
      inNotes = true;
      continue;
    }
    if (inNotes) continue;
    if (/^#+\s/.test(line)) continue;
    if (/^---+$/.test(line)) continue;
    if (/^\s*-\s/.test(line)) continue;
    out.push(
      line
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/\*([^*]+)\*/g, "$1")
        .replace(/_+([^_]+)_+/g, "$1")
        .replace(/`+([^`]+)`+/g, "$1"),
    );
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function wordsPerMinuteEstimate(text: string): number {
  const words = text.split(/\s+/).filter(Boolean).length;
  if (words === 0) return 0;
  return Math.round((words / 140) * 60);
}
