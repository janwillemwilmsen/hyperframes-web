import { execHyperframes } from "./spawnCli.js";
import { projectDir } from "../paths.js";
import { projectExists } from "./projects.js";

export interface InspectIssue {
  schemaVersion?: string;
  rule?: string;
  severity?: "error" | "warning" | "info";
  /** Either a single timestamp or a collapsed range "1.5-3.0". */
  timestamp?: string | number;
  selector?: string;
  containerSelector?: string;
  bbox?: { x: number; y: number; width: number; height: number };
  containerBbox?: { x: number; y: number; width: number; height: number };
  overflowSides?: string[];
  message?: string;
  fixHint?: string;
  text?: string;
}

export interface InspectResult {
  ok: boolean;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  issues: InspectIssue[];
  raw: string;
  exitCode: number;
}

export async function runInspect(slug: string): Promise<InspectResult> {
  if (!projectExists(slug)) throw new Error(`Project '${slug}' not found`);
  const cwd = projectDir(slug);
  // Inspect bundles + serves the project + spins up Chrome headless. Be patient.
  const r = await execHyperframes(["inspect", "--json"], {
    cwd,
    timeout: 240_000,
  });
  const stdout = (r.stdout ?? "") as string;
  const stderr = (r.stderr ?? "") as string;
  const raw = stdout + (stderr ? `\n${stderr}` : "");

  let issues: InspectIssue[] = [];
  let errorCount = 0;
  let warningCount = 0;
  let infoCount = 0;
  try {
    const parsed = JSON.parse(stdout);
    if (Array.isArray(parsed?.issues)) issues = parsed.issues;
    errorCount = Number(parsed?.errorCount ?? parsed?.errors ?? 0);
    warningCount = Number(parsed?.warningCount ?? parsed?.warnings ?? 0);
    infoCount = Number(parsed?.infoCount ?? parsed?.infos ?? 0);
  } catch {
    for (const i of issues) {
      if (i.severity === "error") errorCount++;
      else if (i.severity === "warning") warningCount++;
      else infoCount++;
    }
  }
  return {
    ok: errorCount === 0,
    errorCount,
    warningCount,
    infoCount,
    issues,
    raw,
    exitCode: typeof r.exitCode === "number" ? r.exitCode : -1,
  };
}
