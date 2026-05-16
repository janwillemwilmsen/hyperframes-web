import { execHyperframes } from "./spawnCli.js";
import { projectDir } from "../paths.js";
import { projectExists } from "./projects.js";

export type LintSeverity = "error" | "warning" | "info";

export interface LintFinding {
  severity: LintSeverity;
  code: string;
  message: string;
  file?: string;
  selector?: string;
  elementId?: string;
  fixHint?: string;
  snippet?: string;
}

export interface LintResult {
  ok: boolean;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  findings: LintFinding[];
  raw: string;
  exitCode: number;
}

/**
 * Run `npx hyperframes lint --json --verbose` from the project directory.
 * The CLI prints a top-level JSON object with `findings`. Surface that to
 * callers, but keep the raw text in case parsing fails.
 */
export async function runLint(slug: string): Promise<LintResult> {
  if (!projectExists(slug)) throw new Error(`Project '${slug}' not found`);
  const cwd = projectDir(slug);
  const r = await execHyperframes(["lint", "--json", "--verbose"], {
    cwd,
    timeout: 60_000,
  });
  const stdout = (r.stdout ?? "") as string;
  const stderr = (r.stderr ?? "") as string;
  const raw = stdout + (stderr ? `\n${stderr}` : "");

  let findings: LintFinding[] = [];
  let errorCount = 0;
  let warningCount = 0;
  let infoCount = 0;
  try {
    const parsed = JSON.parse(stdout);
    if (Array.isArray(parsed?.findings)) findings = parsed.findings;
    errorCount = Number(parsed?.errorCount ?? 0);
    warningCount = Number(parsed?.warningCount ?? 0);
    infoCount = Number(parsed?.infoCount ?? 0);
  } catch {
    // Fallback: count from severities if findings parsed but counts didn't.
    for (const f of findings) {
      if (f.severity === "error") errorCount++;
      else if (f.severity === "warning") warningCount++;
      else infoCount++;
    }
  }
  return {
    ok: errorCount === 0,
    errorCount,
    warningCount,
    infoCount,
    findings,
    raw,
    exitCode: typeof r.exitCode === "number" ? r.exitCode : -1,
  };
}
