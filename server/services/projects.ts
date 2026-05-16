import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { projectDir, safeResolve } from "../paths.js";

export interface ProjectMeta {
  slug: string;
  displayName: string;
  sourceUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectListItem extends ProjectMeta {
  sizeBytes: number;
  tags: ProjectTag[];
}

export type ProjectTag = "html" | "narr" | "mp4" | "captures";

const META_FILE = "meta.json";
const HF_JSON = "hyperframes.json";

/** Lowercase + replace non-alphanum with `-`, collapse repeats, trim edges. */
function kebab(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

/**
 * Derive a slug from a URL or freeform name.
 *  - URL → `host-pathsegments` (e.g. `https://x.com/a/b` → `x-com-a-b`)
 *  - Plain string → kebab-cased
 */
export function deriveSlug(input: string): {
  slug: string;
  sourceUrl: string | null;
  displayName: string;
} {
  const trimmed = input.trim();
  if (!trimmed) throw new Error("empty input");

  let url: URL | null = null;
  try {
    if (/^https?:\/\//i.test(trimmed)) url = new URL(trimmed);
  } catch {
    /* fall through to plain-name handling */
  }

  if (url) {
    const host = url.hostname.replace(/^www\./, "");
    const slugBase = `${host}${url.pathname}`.replace(/\/+$/, "");
    const slug = kebab(slugBase);
    if (!slug) throw new Error("could not derive slug from URL");
    return { slug, sourceUrl: url.toString(), displayName: slug };
  }

  const slug = kebab(trimmed);
  if (!slug) throw new Error("invalid project name");
  return { slug, sourceUrl: null, displayName: trimmed };
}

export function projectExists(slug: string): boolean {
  return fs.existsSync(path.join(projectDir(slug), META_FILE));
}

export async function createProject(input: string): Promise<ProjectMeta> {
  const { slug, sourceUrl, displayName } = deriveSlug(input);
  if (projectExists(slug)) {
    throw new Error(`Project '${slug}' already exists`);
  }
  const dir = projectDir(slug);
  await fsp.mkdir(dir, { recursive: true });

  const now = new Date().toISOString();
  const meta: ProjectMeta = {
    slug,
    displayName,
    sourceUrl,
    createdAt: now,
    updatedAt: now,
  };
  await fsp.writeFile(
    path.join(dir, META_FILE),
    JSON.stringify(meta, null, 2),
  );
  // Drop a default hyperframes.json so `npx hyperframes preview` and friends
  // recognise this folder identically to a CLI-scaffolded project.
  await fsp.writeFile(
    path.join(dir, HF_JSON),
    JSON.stringify(
      {
        $schema: "https://hyperframes.heygen.com/schema/hyperframes.json",
        registry:
          "https://raw.githubusercontent.com/heygen-com/hyperframes/main/registry",
        paths: {
          blocks: "compositions",
          components: "compositions/components",
          assets: "assets",
        },
      },
      null,
      2,
    ),
  );
  return meta;
}

export async function readMeta(slug: string): Promise<ProjectMeta | null> {
  const file = path.join(projectDir(slug), META_FILE);
  try {
    const raw = await fsp.readFile(file, "utf8");
    return JSON.parse(raw) as ProjectMeta;
  } catch {
    return null;
  }
}

export async function writeMeta(
  slug: string,
  patch: Partial<Omit<ProjectMeta, "slug" | "createdAt">>,
): Promise<ProjectMeta> {
  const current = await readMeta(slug);
  if (!current) throw new Error(`Project '${slug}' not found`);
  const next: ProjectMeta = {
    ...current,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  await fsp.writeFile(
    path.join(projectDir(slug), META_FILE),
    JSON.stringify(next, null, 2),
  );
  return next;
}

export async function renameProject(
  slug: string,
  displayName: string,
): Promise<ProjectMeta> {
  const trimmed = displayName.trim();
  if (!trimmed) throw new Error("displayName cannot be empty");
  return writeMeta(slug, { displayName: trimmed });
}

/**
 * Fully delete the project folder. Re-checks containment before the rm to
 * make absolutely sure we never delete anything outside videos/.
 */
export async function deleteProject(slug: string): Promise<void> {
  const dir = projectDir(slug);
  const rel = path.relative(config.videosDir, dir);
  if (rel.startsWith("..") || path.isAbsolute(rel) || !rel) {
    throw new Error("refused: target outside videos/");
  }
  await fsp.rm(dir, { recursive: true, force: true });
}

async function dirSize(dir: string): Promise<number> {
  let total = 0;
  let entries: fs.Dirent[];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    try {
      if (entry.isDirectory()) {
        total += await dirSize(full);
      } else if (entry.isFile()) {
        const st = await fsp.stat(full);
        total += st.size;
      }
    } catch {
      /* ignore unreadable entries */
    }
  }
  return total;
}

async function detectTags(dir: string): Promise<ProjectTag[]> {
  const tags: ProjectTag[] = [];
  if (fs.existsSync(path.join(dir, "index.html"))) tags.push("html");
  if (fs.existsSync(path.join(dir, "narration.wav"))) tags.push("narr");
  const captures = path.join(dir, "captures");
  if (fs.existsSync(captures)) {
    const entries = await fsp.readdir(captures).catch(() => []);
    if (entries.length > 0) tags.push("captures");
  }
  const renders = path.join(dir, "renders");
  if (fs.existsSync(renders)) {
    const entries = await fsp.readdir(renders).catch(() => []);
    if (entries.some((f) => f.toLowerCase().endsWith(".mp4"))) tags.push("mp4");
  }
  return tags;
}

export async function listProjects(): Promise<ProjectListItem[]> {
  // Make sure the videos dir exists
  if (!fs.existsSync(config.videosDir)) {
    await fsp.mkdir(config.videosDir, { recursive: true });
  }
  const entries = await fsp.readdir(config.videosDir, { withFileTypes: true });
  const projects: ProjectListItem[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const slug = entry.name;
    if (slug.startsWith(".")) continue;
    const dir = safeResolve("videos", slug);
    const meta = await readMeta(slug);
    if (!meta) continue;
    const [size, tags] = await Promise.all([dirSize(dir), detectTags(dir)]);
    projects.push({ ...meta, sizeBytes: size, tags });
  }
  projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return projects;
}

export async function getProject(
  slug: string,
): Promise<ProjectListItem | null> {
  const meta = await readMeta(slug);
  if (!meta) return null;
  const dir = projectDir(slug);
  const [sizeBytes, tags] = await Promise.all([dirSize(dir), detectTags(dir)]);
  return { ...meta, sizeBytes, tags };
}
