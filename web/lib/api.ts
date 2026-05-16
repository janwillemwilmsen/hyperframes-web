async function request<T>(input: string, init?: RequestInit): Promise<T> {
  const res = await fetch(input, {
    credentials: "same-origin",
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (res.status === 401) {
    throw new ApiError("unauthorized", 401);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new ApiError(text || res.statusText, res.status);
  }
  return res.json() as Promise<T>;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export interface ProjectMeta {
  slug: string;
  displayName: string;
  sourceUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ProjectTag = "html" | "narr" | "mp4" | "captures";

export interface ProjectListItem extends ProjectMeta {
  sizeBytes: number;
  tags: ProjectTag[];
}

export interface SlugPreview {
  slug: string;
  sourceUrl: string | null;
  displayName: string;
}

export interface PreviewState {
  slug: string | null;
  port: number;
  running: boolean;
  pid: number | null;
  startedAt: string | null;
  recentLog: string[];
}

export interface PortEntry {
  port: number;
  pid: number;
  processName: string;
  isSelf: boolean;
  isPreviewChild: boolean;
}

export type StepKey =
  | "capture"
  | "brief"
  | "design"
  | "script"
  | "storyboard"
  | "narration"
  | "composition"
  | "render";

export interface StepStatuses {
  capture: { done: boolean; count: number };
  brief: { done: boolean };
  design: { done: boolean };
  script: { done: boolean };
  storyboard: { done: boolean };
  narration: { done: boolean };
  composition: { done: boolean; beatCount: number };
  render: { done: boolean; count: number };
}

export type CaptureStatus =
  | "idle"
  | "running"
  | "done"
  | "error"
  | "cancelled";

export interface CaptureSnapshot {
  status: CaptureStatus;
  url: string | null;
  startedAt: string | null;
  endedAt: string | null;
  exitCode: number | null;
  log: string[];
}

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
  path: string;
  name: string;
  type: AssetType;
  sizeBytes: number;
  mtime: string;
  description: string;
  hasOverride: boolean;
}

export type DocKey = "brief" | "design" | "script" | "storyboard";

export interface DocSnapshot {
  key: DocKey;
  file: string;
  exists: boolean;
  content: string;
  size: number;
  mtime: string | null;
}

export type PipelineStep = "design" | "script" | "storyboard" | "composition";
export type PipelineMode = "generate" | "fix";
export type PipelineStatus =
  | "idle"
  | "running"
  | "done"
  | "error"
  | "cancelled";

export interface PipelineSnapshot {
  step: PipelineStep | null;
  mode: PipelineMode;
  fixContext: { path: string; instruction: string } | null;
  status: PipelineStatus;
  startedAt: string | null;
  endedAt: string | null;
  error: string | null;
  partial: string;
  log: string[];
}

export interface PipelineStatusResponse extends PipelineSnapshot {
  geminiConfigured: boolean;
}

export interface ParsedBeat {
  index: number;
  title: string;
  startSec: number | null;
  durationSec: number | null;
  endSec: number | null;
  transitionOut: string;
  copy: string;
  visual: string;
  motion: string;
  pinnedAssets: string[];
}

export interface ParsedStoryboard {
  totalDurationSec: number | null;
  totalBeats: number | null;
  beats: ParsedBeat[];
  preamble: string;
}

export interface Voice {
  id: string;
  language: string;
  gender: "female" | "male" | "unknown";
}

export type TtsStatus =
  | "idle"
  | "running"
  | "done"
  | "error"
  | "cancelled";

export type TtsEngine = "kokoro" | "edge";

export interface TtsParams {
  text: string;
  voice?: string;
  /** Kokoro speed multiplier (e.g. 1.0). Ignored by Edge. */
  speed?: number;
  /** Edge rate as a percent string ("+0%", "+10%", "-15%"). */
  rate?: string;
  fileName: string;
  /** Synthesis backend. Default: "kokoro". */
  engine?: TtsEngine;
}

export interface TtsOutput {
  fileName: string;
  path: string;
  sizeBytes: number;
  durationSec: number | null;
  mtime: string;
}

export interface TtsSnapshot {
  status: TtsStatus;
  params: TtsParams | null;
  startedAt: string | null;
  endedAt: string | null;
  exitCode: number | null;
  output: TtsOutput | null;
  error: string | null;
  log: string[];
}

export interface NarrationFile {
  fileName: string;
  path: string;
  sizeBytes: number;
  durationSec: number | null;
  mtime: string;
}

export type TranscribeStatus =
  | "idle"
  | "running"
  | "done"
  | "error"
  | "cancelled";

export interface TranscribeParams {
  audioFile: string;
  model?: string;
  language?: string;
}

export interface TranscribeOutput {
  fileName: string;
  path: string;
  sizeBytes: number;
  wordCount: number | null;
  durationSec: number | null;
  mtime: string;
}

export interface TranscribeSnapshot {
  status: TranscribeStatus;
  params: TranscribeParams | null;
  startedAt: string | null;
  endedAt: string | null;
  exitCode: number | null;
  output: TranscribeOutput | null;
  error: string | null;
  log: string[];
}

export interface TranscriptWord {
  text: string;
  start: number;
  end: number;
}

export interface Transcript {
  words: TranscriptWord[];
  durationSec: number;
}

// ---- captured tokens (fonts, colors, headings, CTAs, visible text) -------

export interface FontToken {
  family: string;
  weights: number[];
  variable: boolean;
}

export interface HeadingToken {
  level: number;
  text: string;
  fontSize: string;
  fontWeight: string;
  color: string;
}

export interface CtaToken {
  text: string;
  href: string;
}

export interface CaptureTokens {
  source: string | null;
  title: string;
  description: string;
  fonts: FontToken[];
  colors: string[];
  headings: HeadingToken[];
  ctas: CtaToken[];
  hasOverrides: {
    title: boolean;
    description: boolean;
    fonts: boolean;
    colors: boolean;
    headings: boolean;
    ctas: boolean;
  };
}

/** Partial patch — `null` resets a field to the captured baseline. */
export interface CaptureTokensPatch {
  title?: string | null;
  description?: string | null;
  fonts?: FontToken[] | null;
  colors?: string[] | null;
  headings?: HeadingToken[] | null;
  ctas?: CtaToken[] | null;
}

export interface VisibleText {
  source: string | null;
  bytes: number;
  truncated: boolean;
  text: string;
}

export type AlignTarget = "storyboard" | "script";

export interface AlignedSlot {
  index: number;
  title: string;
  oldStartSec: number | null;
  oldDurationSec: number | null;
  newStartSec: number;
  newDurationSec: number;
  transcriptText: string;
}

export interface AlignmentReport {
  totalDurationSec: number;
  detectedGaps: number;
  slotCount: number;
  slots: AlignedSlot[];
}

export interface CompositionFile {
  path: string;
  name: string;
  sizeBytes: number;
  mtime: string;
  isIndex: boolean;
  beatNumber: number | null;
}

export interface CompositionContent {
  path: string;
  content: string;
  size: number;
  mtime: string;
}

export interface LintFinding {
  severity: "error" | "warning" | "info";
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

export interface InspectIssue {
  rule?: string;
  severity?: "error" | "warning" | "info";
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

export type RenderFormat = "mp4" | "webm" | "mov";
export type RenderQuality = "draft" | "standard" | "high";
export type RenderFps = 24 | 30 | 60;
export type RenderStatus =
  | "idle"
  | "running"
  | "done"
  | "error"
  | "cancelled";

export interface RenderParams {
  fileName: string;
  format: RenderFormat;
  fps: RenderFps;
  quality: RenderQuality;
  useGpu: boolean;
  useDocker: boolean;
}

export interface RenderOutput {
  fileName: string;
  path: string;
  sizeBytes: number;
  durationSec: number | null;
  mtime: string;
}

export interface RenderSnapshot {
  status: RenderStatus;
  params: RenderParams | null;
  startedAt: string | null;
  endedAt: string | null;
  exitCode: number | null;
  output: RenderOutput | null;
  error: string | null;
  log: string[];
}

export interface RenderFile {
  fileName: string;
  path: string;
  sizeBytes: number;
  durationSec: number | null;
  mtime: string;
  format: string;
}

export type PromptKey =
  | "skill"
  | "brief"
  | "design"
  | "script"
  | "storyboard"
  | "composition"
  | "fix";

export interface PromptInfo {
  key: PromptKey;
  label: string;
  file: string;
  size: number;
  mtime: string | null;
  exists: boolean;
}

export interface PromptDetail extends PromptInfo {
  content: string;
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

export interface DoctorJson {
  raw: string;
  parsed: unknown;
  exitCode: number;
  cachedAt: string;
}

export const api = {
  health: () => request<{ ok: boolean; version: string }>("/api/health"),
  authStatus: () => request<{ authed: boolean }>("/auth/status"),
  login: (secret: string) =>
    request<{ ok: true }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ secret }),
    }),
  logout: () => request<{ ok: true }>("/auth/logout", { method: "POST" }),
  ping: () => request<{ pong: true }>("/api/ping"),

  listProjects: () =>
    request<{ projects: ProjectListItem[] }>("/api/projects"),
  previewSlug: (input: string) =>
    request<{ ok: true } & SlugPreview>("/api/projects/preview-slug", {
      method: "POST",
      body: JSON.stringify({ input }),
    }),
  createProject: (input: string) =>
    request<{ ok: true; project: ProjectMeta }>("/api/projects", {
      method: "POST",
      body: JSON.stringify({ input }),
    }),
  renameProject: (slug: string, displayName: string) =>
    request<{ ok: true; project: ProjectMeta }>(
      `/api/projects/${encodeURIComponent(slug)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ displayName }),
      },
    ),
  deleteProject: (slug: string) =>
    request<{ ok: true }>(`/api/projects/${encodeURIComponent(slug)}`, {
      method: "DELETE",
    }),

  previewStatus: () => request<PreviewState>("/api/preview/status"),
  startPreview: (slug: string) =>
    request<PreviewState>("/api/preview/start", {
      method: "POST",
      body: JSON.stringify({ slug }),
    }),
  stopPreview: () =>
    request<PreviewState>("/api/preview/stop", { method: "POST" }),

  listPorts: () => request<{ ports: PortEntry[] }>("/api/ports"),
  killPort: (pid: number) =>
    request<{ ok: true } | { ok: false; error: string }>("/api/ports/kill", {
      method: "POST",
      body: JSON.stringify({ pid }),
    }),

  steps: (slug: string) =>
    request<{ project: ProjectListItem; steps: StepStatuses }>(
      `/api/projects/${encodeURIComponent(slug)}/steps`,
    ),

  captureStatus: (slug: string) =>
    request<CaptureSnapshot>(
      `/api/projects/${encodeURIComponent(slug)}/capture/status`,
    ),
  startCapture: (slug: string, url: string) =>
    request<CaptureSnapshot>(
      `/api/projects/${encodeURIComponent(slug)}/capture/start`,
      {
        method: "POST",
        body: JSON.stringify({ url }),
      },
    ),
  cancelCapture: (slug: string) =>
    request<CaptureSnapshot>(
      `/api/projects/${encodeURIComponent(slug)}/capture/cancel`,
      { method: "POST" },
    ),
  captureStreamUrl: (slug: string) =>
    `/api/projects/${encodeURIComponent(slug)}/capture/stream`,

  listAssets: (slug: string) =>
    request<{ assets: Asset[] }>(
      `/api/projects/${encodeURIComponent(slug)}/assets`,
    ),
  setAssetDescription: (slug: string, path: string, description: string) =>
    request<{ ok: true } | { ok: false; error: string }>(
      `/api/projects/${encodeURIComponent(slug)}/assets`,
      {
        method: "PATCH",
        body: JSON.stringify({ path, description }),
      },
    ),
  deleteAsset: (slug: string, path: string) =>
    request<{ ok: true } | { ok: false; error: string }>(
      `/api/projects/${encodeURIComponent(slug)}/assets`,
      {
        method: "DELETE",
        body: JSON.stringify({ path }),
      },
    ),
  describeAssets: (slug: string, paths: string[]) =>
    request<{
      results: Array<
        | { path: string; ok: true; description: string }
        | { path: string; ok: false; error: string }
      >;
    }>(`/api/projects/${encodeURIComponent(slug)}/assets/describe`, {
      method: "POST",
      body: JSON.stringify({ paths }),
    }),
  getTokens: (slug: string) =>
    request<CaptureTokens>(
      `/api/projects/${encodeURIComponent(slug)}/tokens`,
    ),
  updateTokens: (slug: string, patch: CaptureTokensPatch) =>
    request<CaptureTokens>(
      `/api/projects/${encodeURIComponent(slug)}/tokens`,
      { method: "PATCH", body: JSON.stringify(patch) },
    ),
  getVisibleText: (slug: string) =>
    request<VisibleText>(
      `/api/projects/${encodeURIComponent(slug)}/visible-text`,
    ),
  fileUrl: (slug: string, relPath: string) =>
    `/api/projects/${encodeURIComponent(slug)}/file/${relPath
      .split("/")
      .map(encodeURIComponent)
      .join("/")}`,

  readDoc: (slug: string, doc: DocKey) =>
    request<DocSnapshot>(
      `/api/projects/${encodeURIComponent(slug)}/docs/${doc}`,
    ),
  writeDoc: (slug: string, doc: DocKey, content: string) =>
    request<DocSnapshot>(
      `/api/projects/${encodeURIComponent(slug)}/docs/${doc}`,
      { method: "PUT", body: JSON.stringify({ content }) },
    ),
  deleteDoc: (slug: string, doc: DocKey) =>
    request<{ ok: true }>(
      `/api/projects/${encodeURIComponent(slug)}/docs/${doc}`,
      { method: "DELETE" },
    ),

  parsedStoryboard: (slug: string) =>
    request<{
      exists: boolean;
      mtime: string | null;
      parsed: ParsedStoryboard;
    }>(`/api/projects/${encodeURIComponent(slug)}/storyboard/parsed`),

  pipelineStatus: (slug: string) =>
    request<PipelineStatusResponse>(
      `/api/projects/${encodeURIComponent(slug)}/pipeline/status`,
    ),
  pipelineRun: (slug: string, step: PipelineStep) =>
    request<PipelineSnapshot>(
      `/api/projects/${encodeURIComponent(slug)}/pipeline/run`,
      { method: "POST", body: JSON.stringify({ step }) },
    ),
  pipelineCancel: (slug: string) =>
    request<PipelineSnapshot>(
      `/api/projects/${encodeURIComponent(slug)}/pipeline/cancel`,
      { method: "POST" },
    ),
  pipelineStreamUrl: (slug: string) =>
    `/api/projects/${encodeURIComponent(slug)}/pipeline/stream`,

  ttsVoices: (slug: string, engine: TtsEngine = "kokoro") =>
    request<{ voices: Voice[]; engine: TtsEngine }>(
      `/api/projects/${encodeURIComponent(slug)}/tts/voices?engine=${engine}`,
    ),
  ttsStatus: (slug: string) =>
    request<TtsSnapshot>(
      `/api/projects/${encodeURIComponent(slug)}/tts/status`,
    ),
  ttsStart: (slug: string, params: TtsParams) =>
    request<TtsSnapshot>(
      `/api/projects/${encodeURIComponent(slug)}/tts/start`,
      { method: "POST", body: JSON.stringify(params) },
    ),
  ttsCancel: (slug: string) =>
    request<TtsSnapshot>(
      `/api/projects/${encodeURIComponent(slug)}/tts/cancel`,
      { method: "POST" },
    ),
  ttsStreamUrl: (slug: string) =>
    `/api/projects/${encodeURIComponent(slug)}/tts/stream`,

  listNarration: (slug: string) =>
    request<{ files: NarrationFile[] }>(
      `/api/projects/${encodeURIComponent(slug)}/narration`,
    ),
  deleteNarration: (slug: string, fileName: string) =>
    request<{ ok: true } | { ok: false; error: string }>(
      `/api/projects/${encodeURIComponent(slug)}/narration`,
      { method: "DELETE", body: JSON.stringify({ fileName }) },
    ),

  transcribeStatus: (slug: string) =>
    request<TranscribeSnapshot>(
      `/api/projects/${encodeURIComponent(slug)}/transcribe/status`,
    ),
  transcribeStart: (slug: string, params: TranscribeParams) =>
    request<TranscribeSnapshot>(
      `/api/projects/${encodeURIComponent(slug)}/transcribe/start`,
      { method: "POST", body: JSON.stringify(params) },
    ),
  transcribeCancel: (slug: string) =>
    request<TranscribeSnapshot>(
      `/api/projects/${encodeURIComponent(slug)}/transcribe/cancel`,
      { method: "POST" },
    ),
  transcribeStreamUrl: (slug: string) =>
    `/api/projects/${encodeURIComponent(slug)}/transcribe/stream`,
  readTranscript: (slug: string) =>
    request<{ exists: boolean; transcript?: Transcript }>(
      `/api/projects/${encodeURIComponent(slug)}/transcribe/transcript`,
    ),
  deleteTranscript: (slug: string) =>
    request<{ ok: true } | { ok: false; error: string }>(
      `/api/projects/${encodeURIComponent(slug)}/transcribe/transcript`,
      { method: "DELETE" },
    ),
  alignTranscript: (slug: string, target: AlignTarget) =>
    request<{ target: AlignTarget; report: AlignmentReport }>(
      `/api/projects/${encodeURIComponent(slug)}/transcribe/align?target=${target}`,
    ),
  applyTranscriptTimings: (
    slug: string,
    target: AlignTarget,
    slots: AlignedSlot[],
  ) =>
    request<{ ok: true; target: AlignTarget } | { ok: false; error: string }>(
      `/api/projects/${encodeURIComponent(slug)}/transcribe/apply`,
      { method: "POST", body: JSON.stringify({ target, slots }) },
    ),

  listCompositions: (slug: string) =>
    request<{ files: CompositionFile[] }>(
      `/api/projects/${encodeURIComponent(slug)}/compositions`,
    ),
  readComposition: (slug: string, p: string) =>
    request<CompositionContent>(
      `/api/projects/${encodeURIComponent(slug)}/compositions/file?path=${encodeURIComponent(p)}`,
    ),
  writeComposition: (slug: string, p: string, content: string) =>
    request<CompositionContent>(
      `/api/projects/${encodeURIComponent(slug)}/compositions/file`,
      { method: "PUT", body: JSON.stringify({ path: p, content }) },
    ),
  deleteComposition: (slug: string, p: string) =>
    request<{ ok: true } | { ok: false; error: string }>(
      `/api/projects/${encodeURIComponent(slug)}/compositions/file`,
      { method: "DELETE", body: JSON.stringify({ path: p }) },
    ),
  runLint: (slug: string) =>
    request<LintResult>(
      `/api/projects/${encodeURIComponent(slug)}/compositions/lint`,
      { method: "POST" },
    ),
  runInspect: (slug: string) =>
    request<InspectResult>(
      `/api/projects/${encodeURIComponent(slug)}/compositions/inspect`,
      { method: "POST" },
    ),
  pipelineFix: (
    slug: string,
    args: {
      path: string;
      instruction: string;
      lintFindings?: LintFinding[];
      inspectIssues?: InspectIssue[];
    },
  ) =>
    request<PipelineSnapshot>(
      `/api/projects/${encodeURIComponent(slug)}/pipeline/fix`,
      { method: "POST", body: JSON.stringify(args) },
    ),

  listRenders: (slug: string) =>
    request<{ files: RenderFile[] }>(
      `/api/projects/${encodeURIComponent(slug)}/renders`,
    ),
  renderStatus: (slug: string) =>
    request<RenderSnapshot>(
      `/api/projects/${encodeURIComponent(slug)}/renders/status`,
    ),
  renderStart: (slug: string, params: RenderParams) =>
    request<RenderSnapshot>(
      `/api/projects/${encodeURIComponent(slug)}/renders/start`,
      { method: "POST", body: JSON.stringify(params) },
    ),
  renderCancel: (slug: string) =>
    request<RenderSnapshot>(
      `/api/projects/${encodeURIComponent(slug)}/renders/cancel`,
      { method: "POST" },
    ),
  renderStreamUrl: (slug: string) =>
    `/api/projects/${encodeURIComponent(slug)}/renders/stream`,
  deleteRender: (slug: string, fileName: string) =>
    request<{ ok: true } | { ok: false; error: string }>(
      `/api/projects/${encodeURIComponent(slug)}/renders`,
      { method: "DELETE", body: JSON.stringify({ fileName }) },
    ),

  listPrompts: () => request<{ prompts: PromptInfo[] }>("/api/settings/prompts"),
  readPrompt: (key: PromptKey) =>
    request<PromptDetail>(`/api/settings/prompts/${encodeURIComponent(key)}`),
  writePrompt: (key: PromptKey, content: string) =>
    request<PromptDetail>(`/api/settings/prompts/${encodeURIComponent(key)}`, {
      method: "PUT",
      body: JSON.stringify({ content }),
    }),
  envSummary: () => request<EnvSummary>("/api/settings/env"),
  doctor: (force = false) =>
    request<DoctorJson>(`/api/settings/doctor${force ? "?force=1" : ""}`),
};
