import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { projectDir } from "../paths.js";
import { writeMeta } from "./projects.js";

export type DocKey = "brief" | "design" | "script" | "storyboard";

const FILES: Record<DocKey, string> = {
  brief: "BRIEF.md",
  design: "DESIGN.md",
  script: "SCRIPT.md",
  storyboard: "STORYBOARD.md",
};

export interface DocSnapshot {
  key: DocKey;
  file: string;
  exists: boolean;
  content: string;
  size: number;
  mtime: string | null;
}

export function docPath(slug: string, key: DocKey): string {
  return path.join(projectDir(slug), FILES[key]);
}

export async function readDoc(slug: string, key: DocKey): Promise<DocSnapshot> {
  const file = docPath(slug, key);
  if (!fs.existsSync(file)) {
    return {
      key,
      file: FILES[key],
      exists: false,
      content: "",
      size: 0,
      mtime: null,
    };
  }
  const [content, stat] = await Promise.all([
    fsp.readFile(file, "utf8"),
    fsp.stat(file),
  ]);
  return {
    key,
    file: FILES[key],
    exists: true,
    content,
    size: stat.size,
    mtime: stat.mtime.toISOString(),
  };
}

export async function writeDoc(
  slug: string,
  key: DocKey,
  content: string,
): Promise<DocSnapshot> {
  const file = docPath(slug, key);
  await fsp.writeFile(file, content);
  // Refresh project meta updatedAt so the dashboard sorts properly.
  await writeMeta(slug, {}).catch(() => {});
  return readDoc(slug, key);
}

export async function deleteDoc(slug: string, key: DocKey): Promise<void> {
  const file = docPath(slug, key);
  await fsp.rm(file, { force: true });
  await writeMeta(slug, {}).catch(() => {});
}
