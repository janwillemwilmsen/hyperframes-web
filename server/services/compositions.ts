import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { projectDir } from "../paths.js";
import { projectExists, writeMeta } from "./projects.js";

export interface CompositionFile {
  /** Project-relative path (forward slashes), e.g. "index.html" or "compositions/beat-1.html". */
  path: string;
  name: string;
  sizeBytes: number;
  mtime: string;
  isIndex: boolean;
  /** Parsed beat number for files matching `beat-<n>*`. */
  beatNumber: number | null;
}

function ensureRel(rel: string): string {
  if (!rel) throw new Error("empty path");
  const norm = rel.replace(/\\/g, "/");
  if (norm.startsWith("/") || norm.includes("..") || norm.includes(":")) {
    throw new Error("invalid path");
  }
  if (!norm.toLowerCase().endsWith(".html")) {
    throw new Error("only .html files allowed");
  }
  if (norm !== "index.html" && !norm.startsWith("compositions/")) {
    throw new Error("composition files must be index.html or under compositions/");
  }
  return norm;
}

export async function listCompositionFiles(
  slug: string,
): Promise<CompositionFile[]> {
  if (!projectExists(slug)) throw new Error(`Project '${slug}' not found`);
  const dir = projectDir(slug);
  const out: CompositionFile[] = [];

  const idx = path.join(dir, "index.html");
  if (fs.existsSync(idx)) {
    const stat = await fsp.stat(idx);
    out.push({
      path: "index.html",
      name: "index.html",
      sizeBytes: stat.size,
      mtime: stat.mtime.toISOString(),
      isIndex: true,
      beatNumber: null,
    });
  }

  const compDir = path.join(dir, "compositions");
  if (fs.existsSync(compDir)) {
    const files = await fsp.readdir(compDir).catch(() => []);
    for (const file of files) {
      if (!file.toLowerCase().endsWith(".html")) continue;
      const full = path.join(compDir, file);
      let stat: fs.Stats;
      try {
        stat = await fsp.stat(full);
      } catch {
        continue;
      }
      const beatMatch = file.match(/^beat-(\d+)/i);
      out.push({
        path: `compositions/${file}`,
        name: file,
        sizeBytes: stat.size,
        mtime: stat.mtime.toISOString(),
        isIndex: false,
        beatNumber: beatMatch ? Number(beatMatch[1]) : null,
      });
    }
  }

  out.sort((a, b) => {
    if (a.isIndex !== b.isIndex) return a.isIndex ? -1 : 1;
    if (a.beatNumber !== null && b.beatNumber !== null)
      return a.beatNumber - b.beatNumber;
    return a.path.localeCompare(b.path);
  });
  return out;
}

export interface CompositionContent {
  path: string;
  content: string;
  size: number;
  mtime: string;
}

export async function readComposition(
  slug: string,
  rel: string,
): Promise<CompositionContent> {
  if (!projectExists(slug)) throw new Error(`Project '${slug}' not found`);
  const norm = ensureRel(rel);
  const full = path.join(projectDir(slug), norm);
  const [content, stat] = await Promise.all([
    fsp.readFile(full, "utf8"),
    fsp.stat(full),
  ]);
  return {
    path: norm,
    content,
    size: stat.size,
    mtime: stat.mtime.toISOString(),
  };
}

export async function writeComposition(
  slug: string,
  rel: string,
  content: string,
): Promise<CompositionContent> {
  if (!projectExists(slug)) throw new Error(`Project '${slug}' not found`);
  const norm = ensureRel(rel);
  const full = path.join(projectDir(slug), norm);
  await fsp.mkdir(path.dirname(full), { recursive: true });
  await fsp.writeFile(full, content);
  await writeMeta(slug, {});
  const stat = await fsp.stat(full);
  return {
    path: norm,
    content,
    size: stat.size,
    mtime: stat.mtime.toISOString(),
  };
}

export async function deleteComposition(slug: string, rel: string): Promise<void> {
  if (!projectExists(slug)) throw new Error(`Project '${slug}' not found`);
  const norm = ensureRel(rel);
  if (norm === "index.html") {
    throw new Error("refusing to delete index.html");
  }
  await fsp.rm(path.join(projectDir(slug), norm), { force: true });
  await writeMeta(slug, {}).catch(() => {});
}
