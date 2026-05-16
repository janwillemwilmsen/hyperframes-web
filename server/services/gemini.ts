import { GoogleGenAI } from "@google/genai";
import fsp from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";

let cached: GoogleGenAI | null = null;

function client(): GoogleGenAI {
  if (!config.geminiApiKey) {
    throw new Error(
      "GEMINI_API_KEY is not set. Add it to .env to enable AI generation.",
    );
  }
  if (!cached) cached = new GoogleGenAI({ apiKey: config.geminiApiKey });
  return cached;
}

export interface GenerateOptions {
  /** Use config.geminiModelPro / config.geminiModelFlash, or override directly. */
  model?: "pro" | "flash" | string;
  prompt: string;
  /** Optional system instruction, prepended as `systemInstruction`. */
  system?: string;
  /** Soft cap; the model still chooses where to stop. */
  maxOutputTokens?: number;
}

function resolveModel(model: GenerateOptions["model"]): string {
  if (!model || model === "pro") return config.geminiModelPro;
  if (model === "flash") return config.geminiModelFlash;
  return model;
}

/**
 * Stream Gemini text. Yields delta strings as they arrive. Throws on hard
 * errors (auth, network, model not found, etc.) so callers can surface them.
 */
export async function* streamGenerate(
  opts: GenerateOptions,
): AsyncGenerator<string, void, void> {
  const ai = client();
  const stream = await ai.models.generateContentStream({
    model: resolveModel(opts.model),
    contents: opts.prompt,
    config: {
      systemInstruction: opts.system,
      maxOutputTokens: opts.maxOutputTokens,
    },
  });
  for await (const chunk of stream) {
    const text = chunk.text;
    if (text) yield text;
  }
}

/** Convenience: collect a streamed generation into a single string. */
export async function generate(opts: GenerateOptions): Promise<string> {
  let out = "";
  for await (const piece of streamGenerate(opts)) {
    out += piece;
  }
  return out;
}

export function isGeminiConfigured(): boolean {
  return !!config.geminiApiKey;
}

const IMAGE_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".svg": "image/svg+xml",
};

const DESCRIBE_PROMPT =
  "Write one factual sentence (under 30 words) describing what is visible in this image. " +
  "Focus on subject, colour palette, composition, and notable details. " +
  "No marketing language, no adjectives like 'beautiful' or 'stunning'. " +
  "If the image is a logo or icon, say so. Output the sentence only — no preamble.";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // Gemini's effective inline-data limit.

/**
 * Send a single image to Gemini and ask for a one-sentence description.
 * Mirrors the prose style the CLI's capture step uses, so re-described
 * assets blend in with the original asset-descriptions.md output.
 */
export async function describeImage(absPath: string): Promise<string> {
  const ext = path.extname(absPath).toLowerCase();
  const mime = IMAGE_MIME[ext];
  if (!mime) {
    throw new Error(`Unsupported image type: ${ext || "(no extension)"}`);
  }
  // SVG is text — model handles it as image/svg+xml but text payload is
  // smaller and more accurate. Fall through to inlineData with image/svg+xml.
  const stat = await fsp.stat(absPath);
  if (stat.size > MAX_IMAGE_BYTES) {
    throw new Error(
      `Image too large for Gemini (${stat.size} bytes > ${MAX_IMAGE_BYTES}). ` +
        "Resize before describing.",
    );
  }
  const buf = await fsp.readFile(absPath);
  const base64 = buf.toString("base64");
  const ai = client();
  // Use the Flash model — fast, cheap, and plenty for one-sentence vision.
  const result = await ai.models.generateContent({
    model: config.geminiModelFlash,
    contents: [
      {
        role: "user",
        parts: [
          { text: DESCRIBE_PROMPT },
          { inlineData: { mimeType: mime, data: base64 } },
        ],
      },
    ],
    config: { maxOutputTokens: 200 },
  });
  const text = (result.text ?? "").trim();
  if (!text) {
    throw new Error("Gemini returned an empty description");
  }
  // Gemini sometimes wraps in quotes — strip them so the text fits cleanly
  // into the descriptions list view.
  return text.replace(/^["'`]+|["'`]+$/g, "").trim();
}

export interface ListedModel {
  name: string;
  displayName?: string | undefined;
  description?: string | undefined;
  inputTokenLimit?: number | undefined;
  outputTokenLimit?: number | undefined;
  supportedActions?: string[] | undefined;
}

/**
 * Surface the models the configured API key can actually call. Useful when a
 * generateContent request 404s — that almost always means the model id in
 * .env isn't one this key has access to. Hits the public REST endpoint
 * directly because the pinned @google/genai SDK doesn't expose models.list.
 */
export async function listModels(): Promise<ListedModel[]> {
  if (!config.geminiApiKey) {
    throw new Error(
      "GEMINI_API_KEY is not set. Add it to .env to list available models.",
    );
  }
  const out: ListedModel[] = [];
  let pageToken: string | undefined;
  do {
    const url = new URL(
      "https://generativelanguage.googleapis.com/v1beta/models",
    );
    url.searchParams.set("key", config.geminiApiKey);
    url.searchParams.set("pageSize", "200");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const res = await fetch(url, { method: "GET" });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Gemini list failed: HTTP ${res.status} ${body.slice(0, 240)}`);
    }
    const json = (await res.json()) as {
      models?: Array<Record<string, unknown>>;
      nextPageToken?: string;
    };
    for (const raw of json.models ?? []) {
      out.push({
        name: String(raw.name ?? ""),
        displayName:
          typeof raw.displayName === "string" ? raw.displayName : undefined,
        description:
          typeof raw.description === "string" ? raw.description : undefined,
        inputTokenLimit:
          typeof raw.inputTokenLimit === "number" ? raw.inputTokenLimit : undefined,
        outputTokenLimit:
          typeof raw.outputTokenLimit === "number"
            ? raw.outputTokenLimit
            : undefined,
        supportedActions: Array.isArray(raw.supportedGenerationMethods)
          ? (raw.supportedGenerationMethods as string[])
          : undefined,
      });
    }
    pageToken = json.nextPageToken;
  } while (pageToken);

  // Sort: generateContent-capable first, pro/flash next, then alphabetical.
  out.sort((a, b) => {
    const supports = (m: ListedModel) =>
      (m.supportedActions ?? []).includes("generateContent") ? 0 : 1;
    const tier = (n: string) => {
      const s = n.toLowerCase();
      if (s.includes("pro")) return 0;
      if (s.includes("flash")) return 1;
      return 2;
    };
    const sa = supports(a);
    const sb = supports(b);
    if (sa !== sb) return sa - sb;
    const ta = tier(a.name);
    const tb = tier(b.name);
    if (ta !== tb) return ta - tb;
    return a.name.localeCompare(b.name);
  });
  return out;
}
