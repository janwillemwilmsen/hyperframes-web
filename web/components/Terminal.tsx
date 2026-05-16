import { useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "xterm";
import { FitAddon } from "@xterm/addon-fit";
import "xterm/css/xterm.css";
import { api, type ProjectListItem } from "../lib/api";

interface CliMessage {
  type: "info" | "stdout" | "stderr" | "error" | "exit";
  message?: string;
  data?: string;
  code?: number;
  signal?: string | null;
}

const COMMAND_HINTS = [
  "doctor",
  "info",
  "compositions",
  "lint",
  "inspect",
  "snapshot",
  "render --output renders/out.mp4",
  "capture https://example.com",
  "tts \"Hello world\" --output speech.wav",
];

export function Terminal() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const fitRef = useRef<FitAddon | null>(null);

  const [cmd, setCmd] = useState("doctor");
  const [slug, setSlug] = useState<string>("");
  const [projects, setProjects] = useState<ProjectListItem[]>([]);
  const [running, setRunning] = useState(false);
  const [connected, setConnected] = useState(false);

  // Mount xterm.
  useEffect(() => {
    if (!containerRef.current) return;
    const term = new XTerm({
      theme: {
        background: "#0b0d10",
        foreground: "#e4e4e7",
        cursor: "#3b82f6",
      },
      convertEol: true,
      fontFamily:
        'ui-monospace, SFMono-Regular, Menlo, "Cascadia Mono", monospace',
      fontSize: 12,
      cursorBlink: true,
      disableStdin: true,
      scrollback: 5000,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(containerRef.current);
    fit.fit();
    termRef.current = term;
    fitRef.current = fit;

    term.writeln("\x1b[2;90m# HyperFrames CLI runner — non-interactive\x1b[0m");
    term.writeln(
      "\x1b[2;90m# Choose a project (optional), type a hyperframes subcommand, hit Run.\x1b[0m",
    );

    const onResize = () => fit.fit();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, []);

  // Load project list for the cwd dropdown.
  useEffect(() => {
    api.listProjects().then(({ projects }) => setProjects(projects)).catch(() => {});
  }, []);

  // Open WS connection on mount.
  useEffect(() => {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws/cli`);
    wsRef.current = ws;
    ws.onopen = () => setConnected(true);
    ws.onclose = () => {
      setConnected(false);
      setRunning(false);
      termRef.current?.writeln(
        "\r\n\x1b[31m[connection closed — reload the page to reconnect]\x1b[0m",
      );
    };
    ws.onerror = () =>
      termRef.current?.writeln("\r\n\x1b[31m[websocket error]\x1b[0m");
    ws.onmessage = (e) => {
      const term = termRef.current;
      if (!term) return;
      let msg: CliMessage;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      switch (msg.type) {
        case "info":
          term.writeln(`\x1b[2;90m# ${msg.message ?? ""}\x1b[0m`);
          break;
        case "stdout":
          if (msg.data) term.write(msg.data);
          break;
        case "stderr":
          if (msg.data) term.write(`\x1b[33m${msg.data}\x1b[0m`);
          break;
        case "error":
          term.writeln(`\r\n\x1b[31m✗ ${msg.message ?? "error"}\x1b[0m`);
          setRunning(false);
          break;
        case "exit":
          term.writeln(
            `\r\n\x1b[2;90m[exit code=${msg.code}${
              msg.signal ? ` signal=${msg.signal}` : ""
            }]\x1b[0m`,
          );
          setRunning(false);
          break;
      }
    };
    return () => {
      ws.close();
    };
  }, []);

  function send(payload: object) {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== ws.OPEN) return;
    ws.send(JSON.stringify(payload));
  }

  function onRun(e: React.FormEvent) {
    e.preventDefault();
    if (!cmd.trim() || running || !connected) return;
    setRunning(true);
    send({ args: cmd.trim(), slug: slug || undefined });
  }

  function onKill() {
    send({ kill: true });
  }

  return (
    <div className="flex h-full flex-col">
      <form
        onSubmit={onRun}
        className="flex shrink-0 flex-wrap items-center gap-2 border-b border-ink-700 px-3 py-2"
      >
        <span className="text-xs text-zinc-500">npx hyperframes</span>
        <select
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
          className="rounded border border-ink-600 bg-ink-900 px-2 py-1 text-xs text-zinc-200"
          title="Project (cwd)"
        >
          <option value="">— root —</option>
          {projects.map((p) => (
            <option key={p.slug} value={p.slug}>
              {p.slug}
            </option>
          ))}
        </select>
        <input
          list="cmd-hints"
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
          placeholder="doctor"
          className="min-w-[280px] flex-1 rounded border border-ink-600 bg-ink-900 px-2 py-1 font-mono text-xs text-zinc-100 outline-none focus:border-accent-500"
        />
        <datalist id="cmd-hints">
          {COMMAND_HINTS.map((h) => (
            <option key={h} value={h} />
          ))}
        </datalist>
        <button
          type="submit"
          disabled={!connected || running || !cmd.trim()}
          className="rounded bg-accent-500 px-3 py-1 text-xs font-medium text-white hover:bg-accent-400 disabled:opacity-40"
        >
          {running ? "Running…" : "Run"}
        </button>
        <button
          type="button"
          onClick={onKill}
          disabled={!running}
          className="rounded border border-ink-600 px-2 py-1 text-xs text-zinc-300 hover:border-err/40 hover:text-red-300 disabled:opacity-30"
        >
          Kill
        </button>
        <span
          className={`ml-2 text-[10px] uppercase tracking-wider ${
            connected ? "text-emerald-400" : "text-zinc-500"
          }`}
        >
          {connected ? "● connected" : "○ disconnected"}
        </span>
      </form>
      <div ref={containerRef} className="min-h-0 flex-1 bg-ink-900" />
    </div>
  );
}
