import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";

export type PromptKey =
  | "skill"
  | "brief"
  | "design"
  | "script"
  | "storyboard"
  | "composition"
  | "fix";

const FILES: Record<PromptKey, string> = {
  skill: "skill.md",
  brief: "brief.md",
  design: "design.md",
  script: "script.md",
  storyboard: "storyboard.md",
  composition: "composition.md",
  fix: "fix.md",
};

export const PROMPT_KEYS = Object.keys(FILES) as PromptKey[];

export const PROMPT_LABELS: Record<PromptKey, string> = {
  skill: "Skill — system prompt",
  brief: "Brief — placeholder",
  design: "Design — generation prompt",
  script: "Script — generation prompt",
  storyboard: "Storyboard — generation prompt",
  composition: "Composition — generation prompt",
  fix: "Fix — composition repair prompt",
};

export function isPromptKey(value: unknown): value is PromptKey {
  return typeof value === "string" && (FILES as Record<string, string>)[value] !== undefined;
}

export function promptFile(key: PromptKey): string {
  return path.join(config.promptsDir, FILES[key]);
}

/**
 * Read a prompt by key. Looks in `prompts/<key>.md` (project-bundled). The
 * Settings page exposes these for editing.
 */
export async function readPrompt(key: PromptKey): Promise<string> {
  const file = promptFile(key);
  return fsp.readFile(file, "utf8");
}

export interface PromptInfo {
  key: PromptKey;
  label: string;
  file: string;
  size: number;
  mtime: string | null;
  exists: boolean;
}

export async function listPrompts(): Promise<PromptInfo[]> {
  const out: PromptInfo[] = [];
  for (const key of PROMPT_KEYS) {
    const file = promptFile(key);
    if (!fs.existsSync(file)) {
      out.push({
        key,
        label: PROMPT_LABELS[key],
        file: FILES[key],
        size: 0,
        mtime: null,
        exists: false,
      });
      continue;
    }
    const stat = await fsp.stat(file);
    out.push({
      key,
      label: PROMPT_LABELS[key],
      file: FILES[key],
      size: stat.size,
      mtime: stat.mtime.toISOString(),
      exists: true,
    });
  }
  return out;
}

export async function readPromptInfo(key: PromptKey): Promise<{
  key: PromptKey;
  label: string;
  file: string;
  content: string;
  exists: boolean;
  mtime: string | null;
  size: number;
}> {
  const file = promptFile(key);
  if (!fs.existsSync(file)) {
    return {
      key,
      label: PROMPT_LABELS[key],
      file: FILES[key],
      content: "",
      exists: false,
      mtime: null,
      size: 0,
    };
  }
  const [content, stat] = await Promise.all([
    fsp.readFile(file, "utf8"),
    fsp.stat(file),
  ]);
  return {
    key,
    label: PROMPT_LABELS[key],
    file: FILES[key],
    content,
    exists: true,
    mtime: stat.mtime.toISOString(),
    size: stat.size,
  };
}

export async function writePrompt(key: PromptKey, content: string): Promise<void> {
  await fsp.mkdir(config.promptsDir, { recursive: true });
  await fsp.writeFile(promptFile(key), content);
}
