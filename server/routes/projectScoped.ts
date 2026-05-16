import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import {
  cancelCapture,
  getSnapshot,
  startCapture,
  subscribe,
} from "../services/captureRunner.js";
import {
  deleteAsset,
  listAssets,
  resolveProjectFile,
  setDescription,
} from "../services/assets.js";
import { describeImage, isGeminiConfigured } from "../services/gemini.js";
import {
  patchTokens,
  readTokens,
  readVisibleText,
  type TokenPatch,
} from "../services/captureTokens.js";
import { getProject } from "../services/projects.js";
import { projectDir } from "../paths.js";
import {
  readDoc,
  writeDoc,
  deleteDoc,
  type DocKey,
} from "../services/markdownDocs.js";
import {
  cancelStep,
  getSnapshot as getPipelineSnapshot,
  runFix,
  runStep,
  subscribe as pipelineSubscribe,
  type PipelineStep,
} from "../services/pipelineRunner.js";
import { parseStoryboard } from "../services/storyboardParser.js";
import {
  deleteComposition,
  listCompositionFiles,
  readComposition,
  writeComposition,
} from "../services/compositions.js";
import { runLint } from "../services/lintRunner.js";
import { runInspect } from "../services/inspectRunner.js";
import {
  cancelTts,
  deleteNarration,
  getSnapshot as getTtsSnapshot,
  listNarration,
  startTts,
  subscribe as ttsSubscribe,
} from "../services/ttsRunner.js";
import { listVoicesFor, type TtsEngine } from "../services/voices.js";
import {
  cancelTranscribe,
  deleteTranscript,
  getSnapshot as getTranscribeSnapshot,
  readTranscript,
  startTranscribe,
  subscribe as transcribeSubscribe,
} from "../services/transcribeRunner.js";
import {
  alignScript,
  alignStoryboard,
  applyScriptTimings,
  applyStoryboardTimings,
  type AlignedSlot,
} from "../services/transcriptAlign.js";
import {
  cancelRender,
  deleteRender,
  getSnapshot as getRenderSnapshot,
  listRenders,
  startRender,
  subscribe as renderSubscribe,
  type RenderFormat,
  type RenderFps,
  type RenderQuality,
} from "../services/renderRunner.js";

export const projectScoped = new Hono();

const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

projectScoped.get("/:slug/steps", async (c) => {
  const slug = c.req.param("slug");
  const project = await getProject(slug).catch(() => null);
  if (!project) return c.json({ error: "not_found" }, 404);
  const dir = projectDir(slug);
  const capturesDir = path.join(dir, "captures");
  const renderDir = path.join(dir, "renders");
  const compositionsDir = path.join(dir, "compositions");

  let captureCount = 0;
  if (fs.existsSync(capturesDir)) {
    try {
      const subs = await fsp.readdir(capturesDir);
      captureCount = subs.length;
    } catch {
      /* ignore */
    }
  }

  let renderCount = 0;
  if (fs.existsSync(renderDir)) {
    const files = await fsp.readdir(renderDir).catch(() => []);
    renderCount = files.filter((f) => f.toLowerCase().endsWith(".mp4")).length;
  }

  let beatCount = 0;
  if (fs.existsSync(compositionsDir)) {
    const files = await fsp.readdir(compositionsDir).catch(() => []);
    beatCount = files.filter((f) => /^beat-.*\.html$/i.test(f)).length;
  }

  const steps = {
    capture: { done: captureCount > 0, count: captureCount },
    brief: { done: fs.existsSync(path.join(dir, "BRIEF.md")) },
    design: { done: fs.existsSync(path.join(dir, "DESIGN.md")) },
    script: { done: fs.existsSync(path.join(dir, "SCRIPT.md")) },
    storyboard: { done: fs.existsSync(path.join(dir, "STORYBOARD.md")) },
    narration: { done: fs.existsSync(path.join(dir, "narration.wav")) },
    composition: {
      done: fs.existsSync(path.join(dir, "index.html")),
      beatCount,
    },
    render: { done: renderCount > 0, count: renderCount },
  };

  return c.json({ project, steps });
});

// ---- capture --------------------------------------------------------------
projectScoped.get("/:slug/capture/status", (c) => {
  const slug = c.req.param("slug");
  return c.json(getSnapshot(slug));
});

projectScoped.post("/:slug/capture/start", async (c) => {
  const slug = c.req.param("slug");
  const body = await c.req.json().catch(() => ({}));
  const url = String((body as { url?: unknown })?.url ?? "");
  try {
    return c.json(startCapture(slug, { url }));
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

projectScoped.post("/:slug/capture/cancel", (c) => {
  const slug = c.req.param("slug");
  return c.json(cancelCapture(slug));
});

projectScoped.get("/:slug/capture/stream", (c) => {
  const slug = c.req.param("slug");
  const lastEventId = Number(c.req.header("last-event-id") ?? "0") || 0;

  return streamSSE(c, async (stream) => {
    let cleanup: (() => void) | null = null;
    let aborted = false;
    const sub = (e: { id: number; type: string; data: string }) => {
      if (aborted) return;
      stream
        .writeSSE({
          id: String(e.id),
          event: e.type,
          data: e.data,
        })
        .catch(() => {
          aborted = true;
        });
    };
    cleanup = subscribe(slug, sub, lastEventId);
    // Push the current snapshot right away so reconnecting clients see state.
    const snap = getSnapshot(slug);
    await stream.writeSSE({
      event: "status",
      data: JSON.stringify(snap),
    });

    // Keep the connection open while the run is active. Once the snapshot
    // becomes terminal, the client can decide to close — but we keep streaming
    // any further events (e.g. logs after a status flip).
    await new Promise<void>((resolve) => {
      const ka = setInterval(async () => {
        if (aborted) {
          clearInterval(ka);
          resolve();
          return;
        }
        try {
          await stream.writeSSE({ event: "ping", data: "1" });
        } catch {
          aborted = true;
          clearInterval(ka);
          resolve();
        }
      }, 25_000);
      stream.onAbort(() => {
        aborted = true;
        clearInterval(ka);
        resolve();
      });
    });
    cleanup?.();
  });
});

// ---- assets ---------------------------------------------------------------
projectScoped.get("/:slug/assets", async (c) => {
  const slug = c.req.param("slug");
  try {
    const assets = await listAssets(slug);
    return c.json({ assets });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

projectScoped.patch("/:slug/assets", async (c) => {
  const slug = c.req.param("slug");
  const body = await c.req.json().catch(() => ({}));
  const rel = String((body as { path?: unknown })?.path ?? "");
  const description = String((body as { description?: unknown })?.description ?? "");
  try {
    await setDescription(slug, rel, description);
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ ok: false, error: (err as Error).message }, 400);
  }
});

projectScoped.delete("/:slug/assets", async (c) => {
  const slug = c.req.param("slug");
  const body = await c.req.json().catch(() => ({}));
  const rel = String((body as { path?: unknown })?.path ?? "");
  try {
    await deleteAsset(slug, rel);
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ ok: false, error: (err as Error).message }, 400);
  }
});

// ---- captured tokens (fonts, colors, headings, CTAs, visible text) -------
projectScoped.get("/:slug/tokens", async (c) => {
  const slug = c.req.param("slug");
  try {
    const tokens = await readTokens(slug);
    return c.json(tokens);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

projectScoped.patch("/:slug/tokens", async (c) => {
  const slug = c.req.param("slug");
  const body = await c.req.json().catch(() => ({}));
  // Only forward known fields — the service does shape validation.
  const patch: TokenPatch = {};
  if ("title" in body) patch.title = (body as TokenPatch).title;
  if ("description" in body) patch.description = (body as TokenPatch).description;
  if ("fonts" in body) patch.fonts = (body as TokenPatch).fonts;
  if ("colors" in body) patch.colors = (body as TokenPatch).colors;
  if ("headings" in body) patch.headings = (body as TokenPatch).headings;
  if ("ctas" in body) patch.ctas = (body as TokenPatch).ctas;
  try {
    const tokens = await patchTokens(slug, patch);
    return c.json(tokens);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

projectScoped.get("/:slug/visible-text", async (c) => {
  const slug = c.req.param("slug");
  try {
    const data = await readVisibleText(slug);
    return c.json(data);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

/**
 * Describe one or more captured images with Gemini vision and persist the
 * result as a user-override description (so it survives recapture).
 *
 * Body: { paths: string[] }
 * Response: { results: { path: string; ok: true; description: string }
 *                       | { path: string; ok: false; error: string }[] }
 *
 * Each path is processed sequentially to stay polite to Gemini's free-tier
 * RPM limit; the per-image latency is dominated by the model anyway.
 */
projectScoped.post("/:slug/assets/describe", async (c) => {
  const slug = c.req.param("slug");
  if (!isGeminiConfigured()) {
    return c.json(
      { error: "GEMINI_API_KEY is not set — add it to .env to use vision." },
      400,
    );
  }
  const body = await c.req.json().catch(() => ({}));
  const pathsRaw = (body as { paths?: unknown })?.paths;
  if (!Array.isArray(pathsRaw) || pathsRaw.length === 0) {
    return c.json({ error: "paths array is required" }, 400);
  }
  const paths = pathsRaw.filter((p): p is string => typeof p === "string");
  type Result =
    | { path: string; ok: true; description: string }
    | { path: string; ok: false; error: string };
  const results: Result[] = [];
  for (const rel of paths) {
    try {
      const abs = resolveProjectFile(slug, rel);
      const description = await describeImage(abs);
      await setDescription(slug, rel, description);
      results.push({ path: rel, ok: true, description });
    } catch (err) {
      results.push({ path: rel, ok: false, error: (err as Error).message });
    }
  }
  return c.json({ results });
});

// ---- docs (BRIEF/DESIGN/SCRIPT/STORYBOARD) -------------------------------
const DOC_KEYS: readonly DocKey[] = ["brief", "design", "script", "storyboard"];

projectScoped.get("/:slug/docs/:doc", async (c) => {
  const slug = c.req.param("slug");
  const doc = c.req.param("doc") as DocKey;
  if (!DOC_KEYS.includes(doc)) return c.json({ error: "unknown doc" }, 404);
  return c.json(await readDoc(slug, doc));
});

projectScoped.put("/:slug/docs/:doc", async (c) => {
  const slug = c.req.param("slug");
  const doc = c.req.param("doc") as DocKey;
  if (!DOC_KEYS.includes(doc)) return c.json({ error: "unknown doc" }, 404);
  const body = await c.req.json().catch(() => ({}));
  const content = String((body as { content?: unknown })?.content ?? "");
  return c.json(await writeDoc(slug, doc, content));
});

projectScoped.delete("/:slug/docs/:doc", async (c) => {
  const slug = c.req.param("slug");
  const doc = c.req.param("doc") as DocKey;
  if (!DOC_KEYS.includes(doc)) return c.json({ error: "unknown doc" }, 404);
  await deleteDoc(slug, doc);
  return c.json({ ok: true });
});

// Parsed storyboard view used by the form tab.
projectScoped.get("/:slug/storyboard/parsed", async (c) => {
  const slug = c.req.param("slug");
  const snap = await readDoc(slug, "storyboard");
  return c.json({
    exists: snap.exists,
    mtime: snap.mtime,
    parsed: parseStoryboard(snap.content),
  });
});

// ---- pipeline (Gemini-driven generation for Design/Script/Storyboard/Composition) ----
const PIPELINE_STEPS: readonly PipelineStep[] = [
  "design",
  "script",
  "storyboard",
  "composition",
];

projectScoped.get("/:slug/pipeline/status", (c) => {
  const slug = c.req.param("slug");
  return c.json({
    geminiConfigured: isGeminiConfigured(),
    ...getPipelineSnapshot(slug),
  });
});

projectScoped.post("/:slug/pipeline/run", async (c) => {
  const slug = c.req.param("slug");
  const body = await c.req.json().catch(() => ({}));
  const step = (body as { step?: unknown })?.step as PipelineStep;
  if (!PIPELINE_STEPS.includes(step)) {
    return c.json({ error: `step must be one of ${PIPELINE_STEPS.join(", ")}` }, 400);
  }
  try {
    return c.json(await runStep(slug, step));
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

projectScoped.post("/:slug/pipeline/cancel", (c) => {
  const slug = c.req.param("slug");
  return c.json(cancelStep(slug));
});

projectScoped.post("/:slug/pipeline/fix", async (c) => {
  const slug = c.req.param("slug");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const path = String(body.path ?? "");
  const instruction = String(body.instruction ?? "");
  const lintFindings = Array.isArray(body.lintFindings)
    ? (body.lintFindings as never[])
    : [];
  const inspectIssues = Array.isArray(body.inspectIssues)
    ? (body.inspectIssues as never[])
    : [];
  try {
    return c.json(
      await runFix(slug, { path, instruction, lintFindings, inspectIssues }),
    );
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

projectScoped.get("/:slug/pipeline/stream", (c) => {
  const slug = c.req.param("slug");
  const lastEventId = Number(c.req.header("last-event-id") ?? "0") || 0;
  return streamSSE(c, async (stream) => {
    let aborted = false;
    const sub = (e: { id: number; type: string; data: string }) => {
      if (aborted) return;
      stream
        .writeSSE({ id: String(e.id), event: e.type, data: e.data })
        .catch(() => {
          aborted = true;
        });
    };
    const cleanup = pipelineSubscribe(slug, sub, lastEventId);
    const snap = getPipelineSnapshot(slug);
    await stream.writeSSE({ event: "status", data: JSON.stringify(snap) });
    await new Promise<void>((resolve) => {
      const ka = setInterval(async () => {
        if (aborted) {
          clearInterval(ka);
          resolve();
          return;
        }
        try {
          await stream.writeSSE({ event: "ping", data: "1" });
        } catch {
          aborted = true;
          clearInterval(ka);
          resolve();
        }
      }, 25_000);
      stream.onAbort(() => {
        aborted = true;
        clearInterval(ka);
        resolve();
      });
    });
    cleanup();
  });
});

// ---- compositions (HTML files) -------------------------------------------
projectScoped.get("/:slug/compositions", async (c) => {
  const slug = c.req.param("slug");
  try {
    const files = await listCompositionFiles(slug);
    return c.json({ files });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

projectScoped.get("/:slug/compositions/file", async (c) => {
  const slug = c.req.param("slug");
  const rel = c.req.query("path") ?? "";
  try {
    return c.json(await readComposition(slug, rel));
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

projectScoped.put("/:slug/compositions/file", async (c) => {
  const slug = c.req.param("slug");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const rel = String(body.path ?? "");
  const content = String(body.content ?? "");
  try {
    return c.json(await writeComposition(slug, rel, content));
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

projectScoped.delete("/:slug/compositions/file", async (c) => {
  const slug = c.req.param("slug");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const rel = String(body.path ?? "");
  try {
    await deleteComposition(slug, rel);
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ ok: false, error: (err as Error).message }, 400);
  }
});

projectScoped.post("/:slug/compositions/lint", async (c) => {
  const slug = c.req.param("slug");
  try {
    return c.json(await runLint(slug));
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

projectScoped.post("/:slug/compositions/inspect", async (c) => {
  const slug = c.req.param("slug");
  try {
    return c.json(await runInspect(slug));
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

// ---- narration (TTS via Kokoro or Microsoft Edge) ------------------------
projectScoped.get("/:slug/tts/voices", async (c) => {
  const engineRaw = c.req.query("engine");
  const engine: TtsEngine = engineRaw === "edge" ? "edge" : "kokoro";
  try {
    const voices = await listVoicesFor(engine);
    return c.json({ voices, engine });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 500);
  }
});

projectScoped.get("/:slug/tts/status", (c) => {
  const slug = c.req.param("slug");
  return c.json(getTtsSnapshot(slug));
});

projectScoped.post("/:slug/tts/start", async (c) => {
  const slug = c.req.param("slug");
  const body = await c.req.json().catch(() => ({}));
  const text = String((body as { text?: unknown })?.text ?? "");
  const voice = (body as { voice?: unknown })?.voice;
  const speedRaw = (body as { speed?: unknown })?.speed;
  const rateRaw = (body as { rate?: unknown })?.rate;
  const engineRaw = (body as { engine?: unknown })?.engine;
  const fileName = String(
    (body as { fileName?: unknown })?.fileName ?? "narration.wav",
  );
  const speed =
    typeof speedRaw === "number" && Number.isFinite(speedRaw)
      ? speedRaw
      : undefined;
  const rate =
    typeof rateRaw === "string" && /^[+-]?\d+%$/.test(rateRaw) ? rateRaw : undefined;
  const engine: TtsEngine = engineRaw === "edge" ? "edge" : "kokoro";
  try {
    return c.json(
      await startTts(slug, {
        text,
        voice: typeof voice === "string" && voice ? voice : undefined,
        speed,
        rate,
        fileName,
        engine,
      }),
    );
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

projectScoped.post("/:slug/tts/cancel", (c) => {
  const slug = c.req.param("slug");
  return c.json(cancelTts(slug));
});

projectScoped.get("/:slug/tts/stream", (c) => {
  const slug = c.req.param("slug");
  const lastEventId = Number(c.req.header("last-event-id") ?? "0") || 0;
  return streamSSE(c, async (stream) => {
    let aborted = false;
    const sub = (e: { id: number; type: string; data: string }) => {
      if (aborted) return;
      stream
        .writeSSE({ id: String(e.id), event: e.type, data: e.data })
        .catch(() => {
          aborted = true;
        });
    };
    const cleanup = ttsSubscribe(slug, sub, lastEventId);
    await stream.writeSSE({
      event: "status",
      data: JSON.stringify(getTtsSnapshot(slug)),
    });
    await new Promise<void>((resolve) => {
      const ka = setInterval(async () => {
        if (aborted) {
          clearInterval(ka);
          resolve();
          return;
        }
        try {
          await stream.writeSSE({ event: "ping", data: "1" });
        } catch {
          aborted = true;
          clearInterval(ka);
          resolve();
        }
      }, 25_000);
      stream.onAbort(() => {
        aborted = true;
        clearInterval(ka);
        resolve();
      });
    });
    cleanup();
  });
});

projectScoped.get("/:slug/narration", async (c) => {
  const slug = c.req.param("slug");
  try {
    const files = await listNarration(slug);
    return c.json({ files });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

projectScoped.delete("/:slug/narration", async (c) => {
  const slug = c.req.param("slug");
  const body = await c.req.json().catch(() => ({}));
  const fileName = String((body as { fileName?: unknown })?.fileName ?? "");
  try {
    await deleteNarration(slug, fileName);
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ ok: false, error: (err as Error).message }, 400);
  }
});

// ---- transcribe (Whisper word-level timing) ------------------------------
projectScoped.get("/:slug/transcribe/status", (c) => {
  return c.json(getTranscribeSnapshot(c.req.param("slug")));
});

projectScoped.post("/:slug/transcribe/start", async (c) => {
  const slug = c.req.param("slug");
  const body = await c.req.json().catch(() => ({}));
  const audioFile = String(
    (body as { audioFile?: unknown })?.audioFile ?? "narration.wav",
  );
  const modelRaw = (body as { model?: unknown })?.model;
  const langRaw = (body as { language?: unknown })?.language;
  const model = typeof modelRaw === "string" && modelRaw ? modelRaw : undefined;
  const language =
    typeof langRaw === "string" && langRaw ? langRaw : undefined;
  try {
    return c.json(
      await startTranscribe(slug, { audioFile, model, language }),
    );
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

projectScoped.post("/:slug/transcribe/cancel", (c) => {
  return c.json(cancelTranscribe(c.req.param("slug")));
});

projectScoped.get("/:slug/transcribe/stream", (c) => {
  const slug = c.req.param("slug");
  const lastEventId = Number(c.req.header("last-event-id") ?? "0") || 0;
  return streamSSE(c, async (stream) => {
    let aborted = false;
    const sub = (e: { id: number; type: string; data: string }) => {
      if (aborted) return;
      stream
        .writeSSE({ id: String(e.id), event: e.type, data: e.data })
        .catch(() => {
          aborted = true;
        });
    };
    const cleanup = transcribeSubscribe(slug, sub, lastEventId);
    await stream.writeSSE({
      event: "status",
      data: JSON.stringify(getTranscribeSnapshot(slug)),
    });
    await new Promise<void>((resolve) => {
      const ka = setInterval(async () => {
        if (aborted) {
          clearInterval(ka);
          resolve();
          return;
        }
        try {
          await stream.writeSSE({ event: "ping", data: "1" });
        } catch {
          aborted = true;
          clearInterval(ka);
          resolve();
        }
      }, 25_000);
      stream.onAbort(() => {
        aborted = true;
        clearInterval(ka);
        resolve();
      });
    });
    cleanup();
  });
});

projectScoped.get("/:slug/transcribe/transcript", async (c) => {
  const slug = c.req.param("slug");
  try {
    const t = await readTranscript(slug);
    if (!t) return c.json({ exists: false });
    return c.json({ exists: true, transcript: t });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

projectScoped.delete("/:slug/transcribe/transcript", async (c) => {
  const slug = c.req.param("slug");
  try {
    await deleteTranscript(slug);
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ ok: false, error: (err as Error).message }, 400);
  }
});

projectScoped.get("/:slug/transcribe/align", async (c) => {
  const slug = c.req.param("slug");
  const target = c.req.query("target") === "script" ? "script" : "storyboard";
  try {
    const report =
      target === "script" ? await alignScript(slug) : await alignStoryboard(slug);
    return c.json({ target, report });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

projectScoped.post("/:slug/transcribe/apply", async (c) => {
  const slug = c.req.param("slug");
  const body = await c.req.json().catch(() => ({}));
  const target =
    (body as { target?: unknown })?.target === "script" ? "script" : "storyboard";
  const slotsRaw = (body as { slots?: unknown })?.slots;
  if (!Array.isArray(slotsRaw) || slotsRaw.length === 0) {
    return c.json({ error: "slots array is required" }, 400);
  }
  const slots = slotsRaw as AlignedSlot[];
  try {
    if (target === "script") await applyScriptTimings(slug, slots);
    else await applyStoryboardTimings(slug, slots);
    return c.json({ ok: true, target });
  } catch (err) {
    return c.json({ ok: false, error: (err as Error).message }, 400);
  }
});

// ---- renders -------------------------------------------------------------
projectScoped.get("/:slug/renders", async (c) => {
  const slug = c.req.param("slug");
  try {
    const files = await listRenders(slug);
    return c.json({ files });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

projectScoped.delete("/:slug/renders", async (c) => {
  const slug = c.req.param("slug");
  const body = await c.req.json().catch(() => ({}));
  const fileName = String((body as { fileName?: unknown })?.fileName ?? "");
  try {
    await deleteRender(slug, fileName);
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ ok: false, error: (err as Error).message }, 400);
  }
});

projectScoped.get("/:slug/renders/status", (c) => {
  const slug = c.req.param("slug");
  return c.json(getRenderSnapshot(slug));
});

projectScoped.post("/:slug/renders/start", async (c) => {
  const slug = c.req.param("slug");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    return c.json(
      await startRender(slug, {
        fileName: String(body.fileName ?? "output.mp4"),
        format: (body.format as RenderFormat) ?? "mp4",
        fps: Number(body.fps ?? 30) as RenderFps,
        quality: (body.quality as RenderQuality) ?? "standard",
        useGpu: !!body.useGpu,
        useDocker: !!body.useDocker,
      }),
    );
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

projectScoped.post("/:slug/renders/cancel", (c) => {
  const slug = c.req.param("slug");
  return c.json(cancelRender(slug));
});

projectScoped.get("/:slug/renders/stream", (c) => {
  const slug = c.req.param("slug");
  const lastEventId = Number(c.req.header("last-event-id") ?? "0") || 0;
  return streamSSE(c, async (stream) => {
    let aborted = false;
    const sub = (e: { id: number; type: string; data: string }) => {
      if (aborted) return;
      stream
        .writeSSE({ id: String(e.id), event: e.type, data: e.data })
        .catch(() => {
          aborted = true;
        });
    };
    const cleanup = renderSubscribe(slug, sub, lastEventId);
    await stream.writeSSE({
      event: "status",
      data: JSON.stringify(getRenderSnapshot(slug)),
    });
    await new Promise<void>((resolve) => {
      const ka = setInterval(async () => {
        if (aborted) {
          clearInterval(ka);
          resolve();
          return;
        }
        try {
          await stream.writeSSE({ event: "ping", data: "1" });
        } catch {
          aborted = true;
          clearInterval(ka);
          resolve();
        }
      }, 25_000);
      stream.onAbort(() => {
        aborted = true;
        clearInterval(ka);
        resolve();
      });
    });
    cleanup();
  });
});

// ---- file server (read-only) ---------------------------------------------
function fileStream(abs: string, start: number, end: number): ReadableStream {
  // Stream from disk (don't buffer the whole file) and swallow client-disconnect
  // errors so an aborted <audio>/<video> Range request can't bubble up as an
  // unhandled rejection and crash the server.
  const node = fs.createReadStream(abs, { start, end });
  node.on("error", () => {});
  return Readable.toWeb(node) as ReadableStream;
}

projectScoped.get("/:slug/file/*", async (c) => {
  const slug = c.req.param("slug");
  // Hono's wildcard captures the suffix; we need the path BELOW /file/.
  const fullPath = c.req.path;
  const marker = `/${slug}/file/`;
  const idx = fullPath.indexOf(marker);
  if (idx === -1) return c.notFound();
  const rel = fullPath.slice(idx + marker.length);
  if (!rel) return c.notFound();
  let abs: string;
  try {
    abs = resolveProjectFile(slug, decodeURIComponent(rel));
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
  let stat: fs.Stats;
  try {
    stat = await fsp.stat(abs);
  } catch {
    return c.notFound();
  }
  if (!stat.isFile()) return c.notFound();
  const ext = path.extname(abs).toLowerCase();
  const ct = MIME[ext] ?? "application/octet-stream";
  const total = stat.size;

  // Range support — required for <audio>/<video> seeking. Without it, the
  // browser issues a Range request, gets a 200 with the full body, and may
  // abort the socket; the abort then surfaces as a write-after-close error.
  const rangeHdr = c.req.header("range");
  if (rangeHdr) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHdr.trim());
    if (!m || (m[1] === "" && m[2] === "")) {
      return new Response(null, {
        status: 416,
        headers: { "content-range": `bytes */${total}`, "accept-ranges": "bytes" },
      });
    }
    const start = m[1] !== "" ? Number(m[1]) : Math.max(0, total - Number(m[2]));
    const end = m[2] !== "" && m[1] !== "" ? Math.min(Number(m[2]), total - 1) : total - 1;
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      end < start ||
      start >= total
    ) {
      return new Response(null, {
        status: 416,
        headers: { "content-range": `bytes */${total}`, "accept-ranges": "bytes" },
      });
    }
    return new Response(fileStream(abs, start, end), {
      status: 206,
      headers: {
        "content-type": ct,
        "content-length": String(end - start + 1),
        "content-range": `bytes ${start}-${end}/${total}`,
        "accept-ranges": "bytes",
        "cache-control": "no-store",
      },
    });
  }

  return new Response(fileStream(abs, 0, total - 1), {
    status: 200,
    headers: {
      "content-type": ct,
      "content-length": String(total),
      "accept-ranges": "bytes",
      "cache-control": "no-store",
    },
  });
});
