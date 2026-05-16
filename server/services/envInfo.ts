import fs from "node:fs";
import { execa } from "execa";
import { config } from "../config.js";
import { execHyperframes } from "./spawnCli.js";

export interface DoctorJson {
  raw: string;
  parsed: unknown;
  exitCode: number;
  cachedAt: string;
}

export interface EnvSummary {
  root: string;
  videosDir: string;
  promptsDir: string;
  port: number;
  apiPort: number;
  previewPort: number;
  geminiConfigured: boolean;
  geminiModelPro: string;
  geminiModelFlash: string;
  secureCookie: boolean;
  envFileExists: boolean;
  ffmpeg: { installed: boolean; version: string | null };
  ffprobe: { installed: boolean; version: string | null };
  python: { installed: boolean; version: string | null };
  node: string;
  platform: string;
}

let doctorCache: DoctorJson | null = null;
let doctorCacheAt = 0;

async function probeVersion(cmd: string, args: string[]): Promise<string | null> {
  try {
    const r = await execa(cmd, args, { reject: false, timeout: 8000 });
    if (r.exitCode !== 0) return null;
    const first = (r.stdout || r.stderr || "").split(/\r?\n/)[0]?.trim() ?? null;
    return first;
  } catch {
    return null;
  }
}

export async function getEnvSummary(): Promise<EnvSummary> {
  const [ffmpeg, ffprobe, python] = await Promise.all([
    probeVersion("ffmpeg", ["-version"]),
    probeVersion("ffprobe", ["-version"]),
    probeVersion(process.platform === "win32" ? "python" : "python3", ["--version"]),
  ]);
  return {
    root: config.root,
    videosDir: config.videosDir,
    promptsDir: config.promptsDir,
    port: config.port,
    apiPort: config.apiPort,
    previewPort: config.previewPort,
    geminiConfigured: !!config.geminiApiKey,
    geminiModelPro: config.geminiModelPro,
    geminiModelFlash: config.geminiModelFlash,
    secureCookie: config.secureCookie,
    envFileExists: fs.existsSync(`${config.root}/.env`),
    ffmpeg: { installed: !!ffmpeg, version: ffmpeg },
    ffprobe: { installed: !!ffprobe, version: ffprobe },
    python: { installed: !!python, version: python },
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
  };
}

/** Run `npx hyperframes doctor --json`, cached for 5 minutes unless `force` is set. */
export async function getDoctor(force = false): Promise<DoctorJson> {
  if (!force && doctorCache && Date.now() - doctorCacheAt < 5 * 60_000) {
    return doctorCache;
  }
  const r = await execHyperframes(["doctor", "--json"], { timeout: 60_000 });
  const stdout = (r.stdout ?? "") as string;
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    parsed = null;
  }
  doctorCache = {
    raw: stdout + ((r.stderr as string) ? `\n${r.stderr}` : ""),
    parsed,
    exitCode: typeof r.exitCode === "number" ? r.exitCode : -1,
    cachedAt: new Date().toISOString(),
  };
  doctorCacheAt = Date.now();
  return doctorCache;
}
