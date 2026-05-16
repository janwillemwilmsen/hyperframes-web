import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Walk up from this file until we find package.json. Works whether we're
// running from `server/` (dev, via tsx) or `dist/server/` (prod, via node).
function resolveRoot(): string {
  let dir = __dirname;
  for (let i = 0; i < 5; i++) {
    if (fs.existsSync(path.join(dir, "package.json"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(__dirname, "..");
}

const ROOT = resolveRoot();

export const config = {
  root: ROOT,
  videosDir: path.join(ROOT, "videos"),
  promptsDir: path.join(ROOT, "prompts"),
  webDistDir: path.join(ROOT, "dist", "web"),

  port: Number(process.env.PORT ?? 5173),
  apiPort: Number(process.env.HYPERFRAMES_API_PORT ?? 5174),
  previewPort: Number(process.env.HYPERFRAMES_PREVIEW_PORT ?? 6001),

  webSecret: process.env.HYPERFRAMES_WEB_SECRET ?? "",
  geminiApiKey: process.env.GEMINI_API_KEY ?? "",

  geminiModelPro: process.env.GEMINI_MODEL_PRO ?? "gemini-3-pro",
  geminiModelFlash: process.env.GEMINI_MODEL_FLASH ?? "gemini-3-flash",

  isDev: process.env.NODE_ENV !== "production",
  // Set HYPERFRAMES_SECURE_COOKIE=1 only when serving over HTTPS (e.g. behind
  // a reverse proxy). For default localhost use the cookie must NOT require
  // HTTPS or the browser/curl will refuse to send it back.
  secureCookie: process.env.HYPERFRAMES_SECURE_COOKIE === "1",
} as const;

export function assertSecretConfigured(): void {
  if (!config.webSecret) {
    throw new Error(
      "HYPERFRAMES_WEB_SECRET is not set. Copy .env.example to .env and choose a value.",
    );
  }
}
