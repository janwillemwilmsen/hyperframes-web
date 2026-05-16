import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { projectDir } from "../paths.js";
import { projectExists } from "./projects.js";

export type AssetType =
  | "image"
  | "svg"
  | "video"
  | "audio"
  | "font"
  | "json"
  | "markdown"
  | "other";

export interface Asset {
  /** Path relative to the project root, e.g. "captures/example-com/assets/hero.png". */
  path: string;
  name: string;
  type: AssetType;
  sizeBytes: number;
  mtime: string;
  description: string;
  hasOverride: boolean;
}

const DESCRIPTIONS_FILE = "descriptions.json";

const EXT_TYPE: Record<string, AssetType> = {
  ".png": "image",
  ".jpg": "image",
  ".jpeg": "image",
  ".webp": "image",
  ".gif": "image",
  ".avif": "image",
  ".bmp": "image",
  ".svg": "svg",
  ".mp4": "video",
  ".webm": "video",
  ".mov": "video",
  ".mp3": "audio",
  ".wav": "audio",
  ".aac": "audio",
  ".ogg": "audio",
  ".flac": "audio",
  ".woff": "font",
  ".woff2": "font",
  ".ttf": "font",
  ".otf": "font",
  ".eot": "font",
  ".json": "json",
  ".md": "markdown",
};

function classify(name: string): AssetType {
  return EXT_TYPE[path.extname(name).toLowerCase()] ?? "other";
}

function ensureRelative(rel: string): string {
  // Reject any path that isn't a normalised relative path.
  if (!rel) throw new Error("empty path");
  const norm = rel.replace(/\\/g, "/");
  if (norm.startsWith("/") || norm.includes("..") || norm.includes(":")) {
    throw new Error("invalid asset path");
  }
  return norm;
}

async function readDescriptions(slug: string): Promise<Record<string, string>> {
  const file = path.join(projectDir(slug), DESCRIPTIONS_FILE);
  try {
    const raw = await fsp.readFile(file, "utf8");
    const parsed = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

async function writeDescriptions(
  slug: string,
  data: Record<string, string>,
): Promise<void> {
  const file = path.join(projectDir(slug), DESCRIPTIONS_FILE);
  await fsp.writeFile(file, JSON.stringify(data, null, 2));
}

/**
 * Reads any auto-generated descriptions written by the hyperframes CLI.
 * Returns a map from project-relative path to description text.
 *
 * The CLI's primary output is `captures/<host>/extracted/asset-descriptions.md`
 * — a markdown file with one bullet per asset. Older capture runs may also
 * leave a JSON sidecar (captured.json/capture.json/assets.json), so those are
 * still parsed as a fallback.
 */
async function loadCaptureMetadata(
  capturesDir: string,
): Promise<Record<string, string>> {
  if (!fs.existsSync(capturesDir)) return {};
  const result: Record<string, string> = {};
  let entries: fs.Dirent[];
  try {
    entries = await fsp.readdir(capturesDir, { withFileTypes: true });
  } catch {
    return {};
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const hostDir = path.join(capturesDir, entry.name);

    // 1) The current CLI writes descriptions here:
    const mdPath = path.join(hostDir, "extracted", "asset-descriptions.md");
    try {
      const raw = await fsp.readFile(mdPath, "utf8");
      await mergeAssetDescriptionsMd(raw, hostDir, capturesDir, entry.name, result);
    } catch {
      /* ignore */
    }

    // 2) Legacy JSON sidecars — keep working for older captures.
    for (const candidate of ["captured.json", "capture.json", "assets.json"]) {
      const file = path.join(hostDir, candidate);
      try {
        const raw = await fsp.readFile(file, "utf8");
        const parsed = JSON.parse(raw);
        collectDescriptions(parsed, capturesDir, entry.name, result);
      } catch {
        /* ignore */
      }
    }
  }
  return result;
}

/**
 * Parse `- name.ext — sizeKB, description text…` lines from
 * asset-descriptions.md. The CLI lists by basename, so we match each entry
 * against any file in the host directory tree with the same name and store
 * the description under the project-relative path of the match.
 */
async function mergeAssetDescriptionsMd(
  raw: string,
  hostDir: string,
  capturesDir: string,
  hostDirName: string,
  out: Record<string, string>,
): Promise<void> {
  // Format: `- filename.ext — sizeKB, description` (em-dash, U+2014).
  // Filenames have no spaces (the CLI sanitises them); the leading `-\s+` and
  // trailing `\s+—` make the boundary unambiguous even if the name contains
  // hyphens.
  const lineRe = /^\s*-\s+(\S+)\s+—\s*(?:[^,]+,\s*)?(.+?)\s*$/u;
  const byName = new Map<string, string>();
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(lineRe);
    if (!m) continue;
    const name = m[1]!.trim();
    const desc = m[2]!.trim();
    if (!name || !desc) continue;
    if (!byName.has(name)) byName.set(name, desc);
  }
  if (byName.size === 0) return;
  // Walk the host dir to find each named file and record its full rel path.
  const projectRoot = path.dirname(capturesDir);
  for (const fileRel of await walk(hostDir, projectRoot)) {
    const base = path.basename(fileRel);
    const desc = byName.get(base);
    if (desc) out[fileRel] = desc;
  }
  // Suppress an unused-binding warning on hostDirName — it's part of the
  // signature for symmetry with collectDescriptions and may be used by
  // future fallbacks that need the host segment without re-deriving it.
  void hostDirName;
}

function collectDescriptions(
  node: unknown,
  capturesRoot: string,
  hostDir: string,
  out: Record<string, string>,
): void {
  if (Array.isArray(node)) {
    for (const item of node) collectDescriptions(item, capturesRoot, hostDir, out);
    return;
  }
  if (node && typeof node === "object") {
    const obj = node as Record<string, unknown>;
    const candidatePath =
      typeof obj.path === "string"
        ? obj.path
        : typeof obj.src === "string"
          ? obj.src
          : typeof obj.file === "string"
            ? obj.file
            : "";
    const candidateDesc =
      typeof obj.description === "string"
        ? obj.description
        : typeof obj.caption === "string"
          ? obj.caption
          : typeof obj.alt === "string"
            ? obj.alt
            : "";
    if (candidatePath && candidateDesc) {
      // Normalise to project-relative path.
      const rel = candidatePath.startsWith("captures/")
        ? candidatePath
        : path.posix.join("captures", hostDir, candidatePath);
      out[rel] = candidateDesc;
    }
    for (const v of Object.values(obj)) {
      collectDescriptions(v, capturesRoot, hostDir, out);
    }
  }
}

async function walk(dir: string, base: string): Promise<string[]> {
  const out: string[] = [];
  let entries: fs.Dirent[];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full).replace(/\\/g, "/");
    if (entry.isDirectory()) {
      out.push(...(await walk(full, base)));
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
  return out;
}

export async function listAssets(slug: string): Promise<Asset[]> {
  if (!projectExists(slug)) throw new Error(`Project '${slug}' not found`);
  const dir = projectDir(slug);
  const capturesDir = path.join(dir, "captures");
  if (!fs.existsSync(capturesDir)) return [];

  const [overrides, autoDescriptions, files] = await Promise.all([
    readDescriptions(slug),
    loadCaptureMetadata(capturesDir),
    walk(capturesDir, dir),
  ]);

  const result: Asset[] = [];
  for (const rel of files) {
    const full = path.join(dir, rel);
    let stat: fs.Stats;
    try {
      stat = await fsp.stat(full);
    } catch {
      continue;
    }
    const userDesc = overrides[rel];
    const autoDesc = autoDescriptions[rel] ?? "";
    result.push({
      path: rel,
      name: path.basename(rel),
      type: classify(rel),
      sizeBytes: stat.size,
      mtime: stat.mtime.toISOString(),
      description: userDesc ?? autoDesc,
      hasOverride: typeof userDesc === "string",
    });
  }
  // Stable sort: type group, then name.
  result.sort((a, b) => {
    const order: AssetType[] = [
      "image",
      "svg",
      "video",
      "audio",
      "font",
      "json",
      "markdown",
      "other",
    ];
    const da = order.indexOf(a.type);
    const db = order.indexOf(b.type);
    if (da !== db) return da - db;
    return a.path.localeCompare(b.path);
  });
  return result;
}

export async function setDescription(
  slug: string,
  rel: string,
  description: string,
): Promise<void> {
  const norm = ensureRelative(rel);
  const all = await readDescriptions(slug);
  if (description.trim() === "") {
    delete all[norm];
  } else {
    all[norm] = description;
  }
  await writeDescriptions(slug, all);
}

export async function deleteAsset(slug: string, rel: string): Promise<void> {
  const norm = ensureRelative(rel);
  if (!norm.startsWith("captures/")) {
    throw new Error("only files under captures/ can be deleted");
  }
  const target = path.join(projectDir(slug), norm);
  await fsp.rm(target, { force: true });
  // Drop any description override so it doesn't dangle.
  const all = await readDescriptions(slug);
  if (norm in all) {
    delete all[norm];
    await writeDescriptions(slug, all);
  }
}

/**
 * Resolve a project-relative file path to an absolute path, with containment
 * check. Used by the file-serving route.
 */
export function resolveProjectFile(slug: string, rel: string): string {
  const norm = ensureRelative(rel);
  return path.join(projectDir(slug), norm);
}
