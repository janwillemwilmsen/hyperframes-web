import { useEffect, useState } from "react";
import {
  api,
  type PipelineStatusResponse,
  type PipelineStep,
} from "../lib/api";

/**
 * Live pipeline state for a project. Subscribes to SSE so streamed deltas
 * update `partial` in real time.
 */
export function usePipeline(slug: string): {
  state: PipelineStatusResponse | null;
  refresh: () => Promise<void>;
  run: (step: PipelineStep) => Promise<void>;
  cancel: () => Promise<void>;
  err: string | null;
} {
  const [state, setState] = useState<PipelineStatusResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function refresh() {
    try {
      setState(await api.pipelineStatus(slug));
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  useEffect(() => {
    setState(null);
    setErr(null);
    void refresh();
  }, [slug]);

  useEffect(() => {
    const es = new EventSource(api.pipelineStreamUrl(slug));
    es.addEventListener("status", (e) => {
      try {
        const snap = JSON.parse((e as MessageEvent).data);
        setState((prev) => ({
          geminiConfigured: prev?.geminiConfigured ?? true,
          ...snap,
        }));
      } catch {
        /* ignore */
      }
    });
    es.addEventListener("delta", (e) => {
      const piece = (e as MessageEvent).data;
      setState((prev) =>
        prev
          ? {
              ...prev,
              partial: prev.partial + piece,
              status: "running",
            }
          : prev,
      );
    });
    es.addEventListener("log", (e) => {
      const line = (e as MessageEvent).data;
      setState((prev) =>
        prev ? { ...prev, log: [...prev.log, line] } : prev,
      );
    });
    return () => es.close();
  }, [slug]);

  return {
    state,
    refresh,
    err,
    async run(step: PipelineStep) {
      // Optimistically flip to "running" so the UI shows the indicator the
      // instant the user clicks, before the POST round-trips. SSE will then
      // overwrite this with authoritative state + streaming deltas.
      setState((prev) =>
        prev
          ? {
              ...prev,
              step,
              mode: "generate",
              status: "running",
              startedAt: new Date().toISOString(),
              endedAt: null,
              error: null,
              partial: "",
              log: ["Requesting generation…"],
            }
          : prev,
      );
      try {
        await api.pipelineRun(slug, step);
        // Do NOT setState from the POST response — SSE owns the live state
        // and would otherwise race with us, causing partial content to
        // flicker as the POST snapshot overwrites accumulated deltas.
      } catch (e) {
        setErr((e as Error).message);
        // The optimistic state never gets a corresponding SSE update if the
        // POST itself failed (e.g. 400 from the gating checks). Roll back.
        setState((prev) =>
          prev
            ? {
                ...prev,
                status: "error",
                error: (e as Error).message,
                endedAt: new Date().toISOString(),
              }
            : prev,
        );
        throw e;
      }
    },
    async cancel() {
      try {
        await api.pipelineCancel(slug);
      } catch (e) {
        setErr((e as Error).message);
      }
    },
  };
}
