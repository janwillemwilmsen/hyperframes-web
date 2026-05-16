import { listAssets } from "./assets.js";
import {
  readComposition,
  writeComposition,
  listCompositionFiles,
} from "./compositions.js";
import { streamGenerate } from "./gemini.js";
import { readDoc, writeDoc, type DocKey } from "./markdownDocs.js";
import { readPrompt } from "./prompts.js";
import { getProject, projectExists } from "./projects.js";
import { listNarration } from "./ttsRunner.js";
import type { LintFinding } from "./lintRunner.js";
import type { InspectIssue } from "./inspectRunner.js";

export type PipelineStep = "design" | "script" | "storyboard" | "composition";

export type PipelineMode = "generate" | "fix";

export type PipelineStatus =
  | "idle"
  | "running"
  | "done"
  | "error"
  | "cancelled";

export interface FixContext {
  path: string;
  instruction: string;
  /** Snapshot of findings the user is currently looking at. */
  lintFindings?: LintFinding[];
  inspectIssues?: InspectIssue[];
}

export interface PipelineEvent {
  id: number;
  type: "log" | "delta" | "status";
  data: string;
}

export interface PipelineSnapshot {
  step: PipelineStep | null;
  mode: PipelineMode;
  fixContext: FixContext | null;
  status: PipelineStatus;
  startedAt: string | null;
  endedAt: string | null;
  error: string | null;
  partial: string;
  log: string[];
}

interface InternalState {
  step: PipelineStep | null;
  mode: PipelineMode;
  fixContext: FixContext | null;
  status: PipelineStatus;
  startedAt: string | null;
  endedAt: string | null;
  error: string | null;
  partial: string;
  log: string[];
  events: PipelineEvent[];
  subs: Set<(e: PipelineEvent) => void>;
  nextId: number;
  abortRequested: boolean;
}

const states = new Map<string, InternalState>();

function getOrInit(slug: string): InternalState {
  let s = states.get(slug);
  if (!s) {
    s = {
      step: null,
      mode: "generate",
      fixContext: null,
      status: "idle",
      startedAt: null,
      endedAt: null,
      error: null,
      partial: "",
      log: [],
      events: [],
      subs: new Set(),
      nextId: 1,
      abortRequested: false,
    };
    states.set(slug, s);
  }
  return s;
}

function emit(s: InternalState, ev: Omit<PipelineEvent, "id">) {
  const event: PipelineEvent = { id: s.nextId++, ...ev };
  s.events.push(event);
  if (s.events.length > 5000) s.events.splice(0, s.events.length - 5000);
  for (const sub of s.subs) {
    try {
      sub(event);
    } catch {
      /* ignore */
    }
  }
}

function pushLog(s: InternalState, line: string) {
  s.log.push(line);
  if (s.log.length > 500) s.log.splice(0, s.log.length - 500);
  emit(s, { type: "log", data: line });
}

function snapshotJson(s: InternalState): string {
  const snap: PipelineSnapshot = {
    step: s.step,
    mode: s.mode,
    fixContext: s.fixContext,
    status: s.status,
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    error: s.error,
    partial: s.partial,
    log: [...s.log],
  };
  return JSON.stringify(snap);
}

export function getSnapshot(slug: string): PipelineSnapshot {
  const s = getOrInit(slug);
  return {
    step: s.step,
    mode: s.mode,
    fixContext: s.fixContext,
    status: s.status,
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    error: s.error,
    partial: s.partial,
    log: [...s.log],
  };
}

export function subscribe(
  slug: string,
  onEvent: (e: PipelineEvent) => void,
  lastEventId = 0,
): () => void {
  const s = getOrInit(slug);
  for (const ev of s.events) if (ev.id > lastEventId) onEvent(ev);
  s.subs.add(onEvent);
  return () => s.subs.delete(onEvent);
}

const STEP_PROMPT_KEY: Record<PipelineStep, "design" | "script" | "storyboard" | "composition"> = {
  design: "design",
  script: "script",
  storyboard: "storyboard",
  composition: "composition",
};

const DOC_KEY_FOR_STEP: Record<Exclude<PipelineStep, "composition">, DocKey> = {
  design: "design",
  script: "script",
  storyboard: "storyboard",
};

function stripFences(body: string, language?: string): string {
  let out = body.trim();
  const fenceRe = language
    ? new RegExp(`^\`\`\`(?:${language}|html|markdown|md)?\\s*\\n?`, "i")
    : /^```(?:html|markdown|md)?\s*\n?/i;
  out = out.replace(fenceRe, "");
  out = out.replace(/\n?```\s*$/i, "");
  return out;
}

async function buildStepPrompt(
  slug: string,
  step: PipelineStep,
): Promise<{ system: string; user: string }> {
  const skill = await readPrompt("skill");
  const stepInstruction = await readPrompt(STEP_PROMPT_KEY[step]);
  const project = await getProject(slug);
  const brief = await readDoc(slug, "brief");
  const design =
    step !== "design" ? await readDoc(slug, "design") : null;
  const script =
    step === "storyboard" || step === "composition"
      ? await readDoc(slug, "script")
      : null;
  const storyboard =
    step === "composition" ? await readDoc(slug, "storyboard") : null;

  const sections: string[] = [stepInstruction, ""];
  sections.push("## Project");
  sections.push(`- slug: ${slug}`);
  if (project?.sourceUrl) sections.push(`- source: ${project.sourceUrl}`);
  sections.push("");

  if (brief.exists) {
    sections.push("## Brief (verbatim from the user)");
    sections.push(brief.content.trim());
    sections.push("");
  } else {
    sections.push("## Brief");
    sections.push("(no brief was provided — infer reasonable defaults)");
    sections.push("");
  }
  if (design?.exists) {
    sections.push("## DESIGN.md");
    sections.push(design.content.trim());
    sections.push("");
  }
  if (script?.exists) {
    sections.push("## SCRIPT.md");
    sections.push(script.content.trim());
    sections.push("");
  }
  if (storyboard?.exists) {
    sections.push("## STORYBOARD.md");
    sections.push(storyboard.content.trim());
    sections.push("");
  }

  if (step === "composition") {
    try {
      const narration = await listNarration(slug);
      const main = narration.find((f) => f.fileName === "narration.wav");
      if (main) {
        sections.push("## Narration");
        sections.push(`- file: narration.wav`);
        if (main.durationSec)
          sections.push(`- duration: ${main.durationSec.toFixed(2)}s`);
        sections.push("");
      }
    } catch {
      /* ignore */
    }
  }

  try {
    const assets = await listAssets(slug);
    if (assets.length > 0) {
      sections.push("## Available capture assets");
      for (const a of assets.slice(0, 200)) {
        const desc = a.description ? ` — ${a.description}` : "";
        sections.push(`- ${a.path} (${a.type})${desc}`);
      }
      sections.push("");
    }
  } catch {
    /* ignore */
  }

  return { system: skill, user: sections.join("\n") };
}

async function buildFixPrompt(
  slug: string,
  ctx: FixContext,
): Promise<{ system: string; user: string }> {
  const skill = await readPrompt("skill");
  const fixInstruction = await readPrompt("fix");
  const file = await readComposition(slug, ctx.path);

  const sections: string[] = [fixInstruction, ""];
  sections.push("## File path");
  sections.push("`" + ctx.path + "`");
  sections.push("");
  sections.push("## Instruction");
  sections.push(ctx.instruction.trim() || "(no extra instruction — fix the findings only)");
  sections.push("");
  sections.push("## Current file contents");
  sections.push("```html");
  sections.push(file.content);
  sections.push("```");
  sections.push("");
  if (ctx.lintFindings && ctx.lintFindings.length > 0) {
    sections.push("## Lint findings");
    sections.push("```json");
    sections.push(JSON.stringify(ctx.lintFindings, null, 2));
    sections.push("```");
    sections.push("");
  }
  if (ctx.inspectIssues && ctx.inspectIssues.length > 0) {
    sections.push("## Inspect findings");
    sections.push("```json");
    sections.push(JSON.stringify(ctx.inspectIssues, null, 2));
    sections.push("```");
    sections.push("");
  }
  return { system: skill, user: sections.join("\n") };
}

function resetForRun(s: InternalState, step: PipelineStep, mode: PipelineMode, fixContext: FixContext | null) {
  s.step = step;
  s.mode = mode;
  s.fixContext = fixContext;
  s.status = "running";
  s.startedAt = new Date().toISOString();
  s.endedAt = null;
  s.error = null;
  s.partial = "";
  s.log = [];
  s.events = [];
  s.nextId = 1;
  s.abortRequested = false;
}

export async function runStep(
  slug: string,
  step: PipelineStep,
): Promise<PipelineSnapshot> {
  if (!projectExists(slug)) throw new Error(`Project '${slug}' not found`);

  const s = getOrInit(slug);
  if (s.status === "running") {
    throw new Error("another generation is already running for this project");
  }
  // Ordering checks.
  if (step === "storyboard") {
    const script = await readDoc(slug, "script");
    if (!script.exists)
      throw new Error("SCRIPT.md must exist before generating the storyboard");
  } else if (step === "script") {
    const design = await readDoc(slug, "design");
    if (!design.exists)
      throw new Error("DESIGN.md must exist before generating the script");
  } else if (step === "composition") {
    const storyboard = await readDoc(slug, "storyboard");
    if (!storyboard.exists)
      throw new Error("STORYBOARD.md must exist before generating the composition");
  }

  resetForRun(s, step, "generate", null);
  emit(s, { type: "status", data: snapshotJson(s) });
  pushLog(s, `Generating ${step} with Gemini…`);

  void (async () => {
    try {
      const { system, user } = await buildStepPrompt(slug, step);
      for await (const delta of streamGenerate({ model: "pro", prompt: user, system })) {
        if (s.abortRequested) {
          s.status = "cancelled";
          break;
        }
        s.partial += delta;
        emit(s, { type: "delta", data: delta });
      }

      if (s.status === "running") {
        let body = s.partial;
        if (step === "composition") {
          body = stripFences(body, "html");
          await writeComposition(slug, "index.html", body);
          const files = await listCompositionFiles(slug);
          pushLog(
            s,
            `Wrote index.html (${body.length} bytes). Composition files: ${files.length}.`,
          );
        } else {
          body = stripFences(body, "markdown");
          await writeDoc(slug, DOC_KEY_FOR_STEP[step], body);
          pushLog(
            s,
            `Wrote ${DOC_KEY_FOR_STEP[step].toUpperCase()}.md (${body.length} bytes).`,
          );
        }
        s.status = "done";
      } else if (s.status === "cancelled") {
        pushLog(s, "Generation cancelled — partial output discarded.");
      }
    } catch (err) {
      s.status = "error";
      s.error = (err as Error).message;
      pushLog(s, `[error] ${(err as Error).message}`);
    } finally {
      s.endedAt = new Date().toISOString();
      emit(s, { type: "status", data: snapshotJson(s) });
    }
  })();

  return getSnapshot(slug);
}

export async function runFix(
  slug: string,
  ctx: FixContext,
): Promise<PipelineSnapshot> {
  if (!projectExists(slug)) throw new Error(`Project '${slug}' not found`);
  if (!ctx.path) throw new Error("path is required");

  const s = getOrInit(slug);
  if (s.status === "running") {
    throw new Error("another generation is already running for this project");
  }
  // Confirm the file exists; readComposition validates the path.
  await readComposition(slug, ctx.path);

  resetForRun(s, "composition", "fix", { ...ctx });
  emit(s, { type: "status", data: snapshotJson(s) });
  pushLog(
    s,
    `Asking Gemini to fix ${ctx.path} (${(ctx.lintFindings?.length ?? 0)} lint, ${(ctx.inspectIssues?.length ?? 0)} inspect findings)…`,
  );

  void (async () => {
    try {
      const { system, user } = await buildFixPrompt(slug, ctx);
      for await (const delta of streamGenerate({ model: "pro", prompt: user, system })) {
        if (s.abortRequested) {
          s.status = "cancelled";
          break;
        }
        s.partial += delta;
        emit(s, { type: "delta", data: delta });
      }
      if (s.status === "running") {
        const body = stripFences(s.partial, "html");
        await writeComposition(slug, ctx.path, body);
        pushLog(s, `Saved ${ctx.path} (${body.length} bytes).`);
        s.status = "done";
      } else if (s.status === "cancelled") {
        pushLog(s, "Fix cancelled — partial output discarded.");
      }
    } catch (err) {
      s.status = "error";
      s.error = (err as Error).message;
      pushLog(s, `[error] ${(err as Error).message}`);
    } finally {
      s.endedAt = new Date().toISOString();
      emit(s, { type: "status", data: snapshotJson(s) });
    }
  })();

  return getSnapshot(slug);
}

export function cancelStep(slug: string): PipelineSnapshot {
  const s = getOrInit(slug);
  if (s.status === "running") {
    s.abortRequested = true;
    pushLog(s, "Cancellation requested…");
  }
  return getSnapshot(slug);
}
