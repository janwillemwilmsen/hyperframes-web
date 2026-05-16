import { useEffect, useState } from "react";
import { PortsPanel } from "./PortsPanel";
import { Terminal } from "./Terminal";
import { api, type PreviewState } from "../lib/api";

type Tab = "ports" | "terminal" | "preview";

export function ToolDrawer() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("ports");
  const [preview, setPreview] = useState<PreviewState | null>(null);

  async function loadPreview() {
    try {
      setPreview(await api.previewStatus());
    } catch {
      setPreview(null);
    }
  }

  useEffect(() => {
    void loadPreview();
    const id = window.setInterval(loadPreview, 15_000);
    return () => window.clearInterval(id);
  }, []);

  async function stopPreview() {
    try {
      await api.stopPreview();
      await loadPreview();
    } catch (e) {
      alert((e as Error).message);
    }
  }

  return (
    <>
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center">
        <div className="pointer-events-auto flex items-center gap-2 rounded-t-md border border-b-0 border-ink-600 bg-ink-800 px-3 py-1 text-xs shadow-lg">
          <span className="text-zinc-500">Tools</span>
          <button
            onClick={() => {
              setTab("ports");
              setOpen(true);
            }}
            className="rounded px-2 py-0.5 hover:bg-ink-700"
          >
            Ports
          </button>
          <button
            onClick={() => {
              setTab("terminal");
              setOpen(true);
            }}
            className="rounded px-2 py-0.5 hover:bg-ink-700"
          >
            Terminal
          </button>
          <span className="mx-1 h-3 w-px bg-ink-600" />
          {preview?.running ? (
            <span className="flex items-center gap-1 text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              preview: {preview.slug} :{preview.port}
              <button
                onClick={stopPreview}
                className="ml-1 rounded border border-ink-600 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:border-err/40 hover:text-red-300"
                title="Stop preview server"
              >
                stop
              </button>
            </span>
          ) : (
            <span className="text-zinc-500">preview: idle</span>
          )}
        </div>
      </div>

      {open && (
        <div className="fixed inset-x-4 bottom-2 top-1/2 z-40 flex flex-col overflow-hidden rounded-lg border border-ink-600 bg-ink-800 shadow-2xl">
          <div className="flex shrink-0 items-center justify-between border-b border-ink-700 bg-ink-800/80 px-3 py-1.5 text-xs">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setTab("ports")}
                className={`rounded px-2 py-1 ${
                  tab === "ports"
                    ? "bg-ink-700 text-zinc-100"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Ports
              </button>
              <button
                onClick={() => setTab("terminal")}
                className={`rounded px-2 py-1 ${
                  tab === "terminal"
                    ? "bg-ink-700 text-zinc-100"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Terminal
              </button>
            </div>
            <button
              onClick={() => setOpen(false)}
              className="rounded px-2 py-1 text-zinc-400 hover:bg-ink-700 hover:text-zinc-100"
            >
              Close
            </button>
          </div>
          <div className="min-h-0 flex-1">
            {tab === "ports" ? <PortsPanel /> : <Terminal />}
          </div>
        </div>
      )}
    </>
  );
}
