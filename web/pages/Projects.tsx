import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  api,
  ApiError,
  type PreviewState,
  type ProjectListItem,
  type ProjectTag,
} from "../lib/api";
import { formatBytes, formatRelativeTime } from "../lib/format";

const TAG_STYLES: Record<ProjectTag, string> = {
  html: "bg-emerald-500/10 text-emerald-300 border-emerald-500/30",
  narr: "bg-violet-500/10 text-violet-300 border-violet-500/30",
  mp4: "bg-amber-500/10 text-amber-300 border-amber-500/30",
  captures: "bg-sky-500/10 text-sky-300 border-sky-500/30",
};

export default function Projects() {
  const [projects, setProjects] = useState<ProjectListItem[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [stoppingPreview, setStoppingPreview] = useState(false);
  const navigate = useNavigate();

  async function load() {
    setLoadErr(null);
    try {
      const [{ projects }, status] = await Promise.all([
        api.listProjects(),
        api.previewStatus().catch(() => null),
      ]);
      setProjects(projects);
      setPreview(status);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        navigate("/login", { replace: true });
        return;
      }
      setLoadErr((e as Error).message);
    }
  }

  async function stopPreview() {
    setStoppingPreview(true);
    try {
      const status = await api.stopPreview();
      setPreview(status);
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setStoppingPreview(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="mx-auto max-w-5xl space-y-8 px-6 py-10">
      <header className="flex items-start justify-between gap-6">
        <div>
          <div className="text-[10px] uppercase tracking-[0.18em] text-zinc-500">
            HyperFrames Studio
          </div>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">
            Projects
          </h1>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-zinc-400">
            Each project folder lives at{" "}
            <code className="rounded bg-ink-800 px-1.5 py-0.5 text-[12px] text-zinc-300">
              videos/&lt;slug&gt;/
            </code>{" "}
            inside this repo. Use the same path with{" "}
            <code className="rounded bg-ink-800 px-1.5 py-0.5 text-[12px] text-zinc-300">
              npx hyperframes preview
            </code>{" "}
            and the stock HyperFrames UI sees the same files.
          </p>
        </div>
        <div className="text-right text-xs text-zinc-500">
          <button
            type="button"
            onClick={stopPreview}
            disabled={!preview?.running || stoppingPreview}
            className="rounded-md border border-ink-600 px-3 py-1.5 text-zinc-300 hover:bg-ink-700 disabled:opacity-40"
          >
            {stoppingPreview ? "Stopping…" : "Stop preview servers"}
          </button>
          <p className="mt-2 max-w-[14rem] leading-relaxed">
            {preview?.running
              ? `Currently previewing ${preview.slug} on :${preview.port}.`
              : "Orphan processes show up in the Ports panel below."}
          </p>
        </div>
      </header>

      <NewProjectForm onCreated={load} />

      <section className="space-y-3">
        <h2 className="text-[10px] uppercase tracking-[0.18em] text-zinc-500">
          Existing projects
        </h2>
        {loadErr && (
          <div className="rounded-md border border-err/30 bg-err/10 p-3 text-sm text-red-300">
            {loadErr}
          </div>
        )}
        {projects === null ? (
          <SkeletonGrid />
        ) : projects.length === 0 ? (
          <p className="rounded-md border border-dashed border-ink-600 p-8 text-center text-sm text-zinc-500">
            No projects yet. Paste a URL above to create one.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {projects.map((p) => (
              <ProjectCard key={p.slug} project={p} onChange={load} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function NewProjectForm({ onCreated }: { onCreated: () => Promise<void> }) {
  const [input, setInput] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const debouncer = useRef<number | null>(null);

  // Debounced server-side slug preview as the user types.
  useEffect(() => {
    if (!input.trim()) {
      setPreview(null);
      return;
    }
    if (debouncer.current) window.clearTimeout(debouncer.current);
    debouncer.current = window.setTimeout(async () => {
      try {
        const result = await api.previewSlug(input);
        setPreview(result.slug);
      } catch {
        setPreview(null);
      }
    }, 200);
    return () => {
      if (debouncer.current) window.clearTimeout(debouncer.current);
    };
  }, [input]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!input.trim() || busy) return;
    setBusy(true);
    setErr(null);
    try {
      await api.createProject(input);
      setInput("");
      setPreview(null);
      await onCreated();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="rounded-xl border border-ink-700 bg-ink-800 p-5"
    >
      <div className="mb-2 text-[10px] uppercase tracking-[0.18em] text-zinc-500">
        New project
      </div>
      <div className="flex gap-3">
        <input
          type="text"
          autoFocus
          placeholder="https://example.com/page  —or—  project-slug"
          className="flex-1 rounded-md border border-ink-600 bg-ink-900 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-500 outline-none focus:border-accent-500"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          className="rounded-md bg-accent-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-accent-400 disabled:opacity-40"
        >
          {busy ? "Creating…" : "Create"}
        </button>
      </div>
      <p className="mt-2 text-[11px] text-zinc-500">
        {preview ? (
          <>
            Slug:{" "}
            <code className="rounded bg-ink-900 px-1 text-zinc-300">
              {preview}
            </code>
          </>
        ) : (
          "Paste a URL to auto-capture, or type a project name."
        )}
      </p>
      {err && <p className="mt-2 text-sm text-err">{err}</p>}
    </form>
  );
}

function ProjectCard({
  project,
  onChange,
}: {
  project: ProjectListItem;
  onChange: () => Promise<void>;
}) {
  const [busy, setBusy] = useState<"none" | "delete">("none");
  const subtitle = useMemo(
    () =>
      `updated ${formatRelativeTime(project.updatedAt)}  ·  ${formatBytes(
        project.sizeBytes,
      )}`,
    [project.updatedAt, project.sizeBytes],
  );

  async function onDelete() {
    if (
      !confirm(
        `Delete "${project.displayName}" and all its files?\n\nThis removes videos/${project.slug}/ permanently.`,
      )
    ) {
      return;
    }
    setBusy("delete");
    try {
      await api.deleteProject(project.slug);
      await onChange();
    } catch (e) {
      alert(`Delete failed: ${(e as Error).message}`);
    } finally {
      setBusy("none");
    }
  }

  return (
    <article className="group flex items-center gap-4 rounded-lg border border-ink-700 bg-ink-800 p-4 transition hover:border-ink-500">
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium text-zinc-100" title={project.displayName}>
          {project.displayName}
        </div>
        <div className="mt-0.5 truncate text-xs text-zinc-500">{subtitle}</div>
        {project.tags.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {project.tags.map((t) => (
              <span
                key={t}
                className={`rounded border px-1.5 py-0.5 text-[10px] uppercase tracking-wider ${TAG_STYLES[t]}`}
              >
                {t}
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={onDelete}
          disabled={busy !== "none"}
          className="rounded-md border border-ink-600 px-2.5 py-1.5 text-xs text-zinc-400 transition hover:border-err/40 hover:text-red-300 disabled:opacity-40"
        >
          {busy === "delete" ? "…" : "Trash"}
        </button>
        <Link
          to={`/p/${encodeURIComponent(project.slug)}`}
          className="rounded-md border border-ink-600 bg-ink-700 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-ink-600"
        >
          Open →
        </Link>
      </div>
    </article>
  );
}

function SkeletonGrid() {
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {Array.from({ length: 4 }).map((_, i) => (
        <div
          key={i}
          className="h-[88px] animate-pulse rounded-lg border border-ink-700 bg-ink-800/60"
        />
      ))}
    </div>
  );
}
