import { useEffect, useState } from "react";
import { api, type PortEntry } from "../lib/api";

export function PortsPanel() {
  const [ports, setPorts] = useState<PortEntry[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  async function load() {
    setErr(null);
    try {
      const { ports } = await api.listPorts();
      setPorts(ports);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  useEffect(() => {
    void load();
    const id = window.setInterval(load, 10_000);
    return () => window.clearInterval(id);
  }, []);

  async function onKill(pid: number) {
    setBusy(pid);
    try {
      const result = await api.killPort(pid);
      if ("ok" in result && result.ok) {
        await load();
      } else if (!result.ok) {
        alert(result.error);
      }
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center justify-between border-b border-ink-700 px-3 py-2">
        <span className="text-xs uppercase tracking-wider text-zinc-500">
          Listening ports (node, chrome, ffmpeg, python)
        </span>
        <button
          onClick={load}
          className="rounded border border-ink-600 px-2 py-1 text-xs text-zinc-300 hover:bg-ink-700"
        >
          Refresh
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {err && (
          <div className="m-3 rounded border border-err/30 bg-err/10 p-2 text-xs text-red-300">
            {err}
          </div>
        )}
        {ports === null ? (
          <p className="p-3 text-xs text-zinc-500">Loading…</p>
        ) : ports.length === 0 ? (
          <p className="p-3 text-xs text-zinc-500">
            Nothing relevant is listening right now.
          </p>
        ) : (
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-ink-800 text-left text-[10px] uppercase tracking-wider text-zinc-500">
              <tr>
                <th className="px-3 py-2">Port</th>
                <th className="px-3 py-2">PID</th>
                <th className="px-3 py-2">Process</th>
                <th className="px-3 py-2">Tag</th>
                <th className="px-3 py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {ports.map((p) => (
                <tr
                  key={`${p.pid}:${p.port}`}
                  className="border-t border-ink-700/60 text-zinc-300"
                >
                  <td className="px-3 py-1.5 font-mono">{p.port}</td>
                  <td className="px-3 py-1.5 font-mono">{p.pid}</td>
                  <td className="px-3 py-1.5">{p.processName}</td>
                  <td className="px-3 py-1.5">
                    {p.isSelf ? (
                      <span className="rounded border border-accent-500/40 bg-accent-500/10 px-1.5 py-0.5 text-[10px] uppercase text-accent-400">
                        Web app
                      </span>
                    ) : p.isPreviewChild ? (
                      <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] uppercase text-emerald-300">
                        Preview
                      </span>
                    ) : (
                      <span className="text-zinc-500">—</span>
                    )}
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    <button
                      disabled={p.isSelf || busy === p.pid}
                      onClick={() => onKill(p.pid)}
                      className="rounded border border-ink-600 px-2 py-0.5 text-zinc-300 hover:border-err/40 hover:text-red-300 disabled:opacity-30"
                      title={p.isSelf ? "Cannot kill the web app itself" : "Kill process tree"}
                    >
                      {busy === p.pid ? "…" : "Kill"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
