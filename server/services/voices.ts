import { execa } from "execa";
import path from "node:path";
import { config } from "../config.js";

export type TtsEngine = "kokoro" | "edge";

export interface Voice {
  id: string;
  /** Human-readable language label, e.g. "American English" or "en-US". */
  language: string;
  /** Inferred from a/e/i prefix-letter conventions: female (f) or male (m). */
  gender: "female" | "male" | "unknown";
}

const LANG_BY_PREFIX: Record<string, string> = {
  a: "American English",
  b: "British English",
  e: "Spanish",
  f: "French",
  h: "Hindi",
  i: "Italian",
  j: "Japanese",
  p: "Brazilian Portuguese",
  z: "Mandarin",
};

let cache: { at: number; voices: Voice[] } | null = null;
let edgeCache: { at: number; voices: Voice[] } | null = null;

function classify(id: string): Voice {
  const first = id[0]?.toLowerCase() ?? "";
  const second = id[1]?.toLowerCase() ?? "";
  return {
    id,
    language: LANG_BY_PREFIX[first] ?? "Unknown",
    gender: second === "f" ? "female" : second === "m" ? "male" : "unknown",
  };
}

function parseFromText(stdout: string): Voice[] {
  const ids = new Set<string>();
  // Voice IDs match the pattern letter+letter+_+name (e.g. am_adam, bf_emma).
  const re = /\b([a-z]{2}_[a-z][a-z0-9_-]*)\b/g;
  for (const line of stdout.split(/\r?\n/)) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      const id = m[1];
      if (id) ids.add(id);
    }
  }
  return [...ids].sort().map(classify);
}

/** Pull the voice list from the CLI, cached for 10 minutes. */
export async function listVoices(force = false): Promise<Voice[]> {
  if (!force && cache && Date.now() - cache.at < 10 * 60_000) {
    return cache.voices;
  }
  const npxCmd = process.platform === "win32" ? "cmd.exe" : "npx";
  const args =
    process.platform === "win32"
      ? ["/d", "/s", "/c", "npx hyperframes tts --list"]
      : ["hyperframes", "tts", "--list"];
  let stdout = "";
  try {
    const r = await execa(npxCmd, args, { reject: false, timeout: 60_000 });
    stdout = (r.stdout || "") + "\n" + (r.stderr || "");
  } catch (err) {
    throw new Error(`tts --list failed: ${(err as Error).message}`);
  }
  const voices = parseFromText(stdout);
  cache = { at: Date.now(), voices };
  return voices;
}

export const PYTHON_CMD = process.platform === "win32" ? "python" : "python3";

export function edgeTtsScriptPath(): string {
  return path.join(config.root, "edge-tts.py");
}

interface EdgeVoiceRaw {
  id: string;
  locale: string;
  gender: string;
  friendlyName: string;
}

/** Pull the Edge TTS voice list via `edge-tts.py --list-voices`, cached. */
export async function listEdgeVoices(force = false): Promise<Voice[]> {
  if (!force && edgeCache && Date.now() - edgeCache.at < 10 * 60_000) {
    return edgeCache.voices;
  }
  let stdout = "";
  try {
    const r = await execa(
      PYTHON_CMD,
      [edgeTtsScriptPath(), "--list-voices"],
      { reject: false, timeout: 60_000 },
    );
    stdout = r.stdout || "";
    if (r.exitCode !== 0) {
      throw new Error(
        `edge-tts --list-voices exited ${r.exitCode}: ${(r.stderr || "").slice(-500)}`,
      );
    }
  } catch (err) {
    throw new Error(`edge-tts list failed: ${(err as Error).message}`);
  }
  let raw: EdgeVoiceRaw[];
  try {
    raw = JSON.parse(stdout);
  } catch (err) {
    throw new Error(`edge-tts list returned non-JSON: ${(err as Error).message}`);
  }
  const voices: Voice[] = raw.map((v) => ({
    id: v.id,
    language: v.locale || "Unknown",
    gender:
      v.gender === "female" ? "female" : v.gender === "male" ? "male" : "unknown",
  }));
  edgeCache = { at: Date.now(), voices };
  return voices;
}

export async function listVoicesFor(engine: TtsEngine, force = false): Promise<Voice[]> {
  return engine === "edge" ? listEdgeVoices(force) : listVoices(force);
}
