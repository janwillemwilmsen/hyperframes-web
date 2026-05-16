import { useCallback, useEffect, useState } from "react";
import {
  Link,
  Navigate,
  NavLink,
  Route,
  Routes,
  useParams,
} from "react-router-dom";
import { api, type ProjectListItem, type StepKey, type StepStatuses } from "../lib/api";
import { Capture } from "../steps/Capture";
import { Brief } from "../steps/Brief";
import { Design } from "../steps/Design";
import { Script } from "../steps/Script";
import { Storyboard } from "../steps/Storyboard";
import { Narration } from "../steps/Narration";
import { Composition } from "../steps/Composition";
import { Render } from "../steps/Render";
import { Stub } from "../steps/Stub";

interface StepDef {
  key: StepKey;
  label: string;
  artifact: string;
  to: string;
}

const STEPS: StepDef[] = [
  { key: "capture", label: "Capture", artifact: "captures/", to: "capture" },
  { key: "brief", label: "Brief", artifact: "BRIEF.md", to: "brief" },
  { key: "design", label: "Design", artifact: "DESIGN.md", to: "design" },
  { key: "script", label: "Script", artifact: "SCRIPT.md", to: "script" },
  {
    key: "storyboard",
    label: "Storyboard",
    artifact: "STORYBOARD.md",
    to: "storyboard",
  },
  { key: "narration", label: "Narration", artifact: "narration.wav", to: "narration" },
  {
    key: "composition",
    label: "Composition",
    artifact: "compositions/beat-N.html",
    to: "composition",
  },
  { key: "render", label: "Render", artifact: "renders/*.mp4", to: "render" },
];

export default function Project() {
  const { slug = "" } = useParams<{ slug: string }>();
  const [data, setData] = useState<{
    project: ProjectListItem;
    steps: StepStatuses;
  } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Stable across renders for a given slug. Step components include this in
  // their SSE effect deps; an unstable ref made them tear down and reopen the
  // EventSource on every parent re-render (every poll, every artifact event),
  // which thrashed the server.
  const refresh = useCallback(async () => {
    try {
      setData(await api.steps(slug));
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [slug]);

  useEffect(() => {
    setErr(null);
    setData(null);
    void refresh();
    const id = window.setInterval(refresh, 8000);
    return () => window.clearInterval(id);
  }, [slug, refresh]);

  if (err) {
    return (
      <div className="p-6 text-sm text-red-300">
        <Link to="/" className="text-zinc-400 hover:text-zinc-200">
          ← All projects
        </Link>
        <p className="mt-4">{err}</p>
      </div>
    );
  }

  return (
    <div className="flex h-full">
      <aside className="flex w-64 shrink-0 flex-col border-r border-ink-700 bg-ink-800/60">
        <div className="border-b border-ink-700 px-4 py-3">
          <Link
            to="/"
            className="text-[11px] uppercase tracking-wider text-zinc-500 hover:text-zinc-300"
          >
            « All projects
          </Link>
          <div className="mt-2 truncate text-sm font-medium text-zinc-100">
            {data?.project.displayName ?? slug}
          </div>
          <div className="text-[10px] text-zinc-500">8 steps · stepper</div>
        </div>
        <nav className="flex-1 overflow-auto py-2">
          {STEPS.map((step, idx) => (
            <SidebarStep
              key={step.key}
              index={idx + 1}
              step={step}
              status={data?.steps[step.key]}
            />
          ))}
        </nav>
      </aside>

      <section className="min-w-0 flex-1 overflow-auto">
        <Routes>
          <Route index element={<Navigate to="capture" replace />} />
          <Route
            path="capture"
            element={
              <Capture slug={slug} onArtifactsChanged={refresh} />
            }
          />
          <Route
            path="brief"
            element={<Brief slug={slug} onArtifactsChanged={refresh} />}
          />
          <Route
            path="design"
            element={<Design slug={slug} onArtifactsChanged={refresh} />}
          />
          <Route
            path="script"
            element={<Script slug={slug} onArtifactsChanged={refresh} />}
          />
          <Route
            path="storyboard"
            element={<Storyboard slug={slug} onArtifactsChanged={refresh} />}
          />
          <Route
            path="narration"
            element={<Narration slug={slug} onArtifactsChanged={refresh} />}
          />
          <Route
            path="composition"
            element={<Composition slug={slug} onArtifactsChanged={refresh} />}
          />
          <Route
            path="render"
            element={<Render slug={slug} onArtifactsChanged={refresh} />}
          />
        </Routes>
      </section>
    </div>
  );
}

function SidebarStep({
  index,
  step,
  status,
}: {
  index: number;
  step: StepDef;
  status: { done: boolean } | undefined;
}) {
  const done = status?.done ?? false;
  return (
    <NavLink
      to={step.to}
      className={({ isActive }) =>
        `flex items-center gap-3 px-4 py-2.5 text-sm transition border-l-2 ${
          isActive
            ? "border-accent-500 bg-ink-700/60 text-zinc-100"
            : "border-transparent text-zinc-400 hover:bg-ink-700/40 hover:text-zinc-200"
        }`
      }
    >
      <span className="w-5 text-right text-[11px] text-zinc-500">{index}</span>
      <span
        className={`h-2 w-2 rounded-full ${
          done ? "bg-emerald-400" : "bg-zinc-600"
        }`}
        title={done ? "Generated" : "Pending"}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{step.label}</span>
        <span className="block truncate text-[10px] text-zinc-500">
          {step.artifact}
        </span>
      </span>
    </NavLink>
  );
}
