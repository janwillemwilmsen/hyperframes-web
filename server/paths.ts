import path from "node:path";
import { config } from "./config.js";

/**
 * Reject any path that escapes the project root. All filesystem reads/writes
 * the server performs must go through this helper — never trust user input
 * (slug, beat name, asset filename) directly.
 */
export function safeResolve(...segments: string[]): string {
  const resolved = path.resolve(config.root, ...segments);
  const rel = path.relative(config.root, resolved);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Path escapes project root: ${segments.join("/")}`);
  }
  return resolved;
}

export function projectDir(slug: string): string {
  if (!/^[a-z0-9][a-z0-9-_]*$/i.test(slug)) {
    throw new Error(`Invalid slug: ${slug}`);
  }
  return safeResolve("videos", slug);
}
