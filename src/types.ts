/**
 * Shared types used across the app.
 *
 * @module
 */
import type { Attachment } from "./attachments";
import type { CodeRun } from "./checks";

/** Weight format: q4f16 (needs shader-f16, faster) or q4f32. */
export type Precision = "f16" | "f32";
/** The model families the app offers. */
export type FamilyKey = "qwen35_4b" | "qwen3_4b" | "gemma4_e2b" | "qwen35_2b" | "qwen3_17b" | "qwen15" | "llama1" | "smol360";

/** One model, available in two precisions. */
export interface ModelFamily
{
  key: FamilyKey;
  name: string;
  /** WebLLM model ID without the quantization suffix, e.g. "Qwen2.5-1.5B-Instruct". */
  base: string;
  /** GPU memory needed, from WebLLM's prebuilt model list. */
  vramMB: Record<Precision, number>;
  /** Can reason in a <think> block before answering (Qwen3 and Qwen3.5). */
  supportsThinking: boolean;
  /** Longest context the model can use here, in tokens: its model card's, or the browser build's if smaller. */
  maxContext: number;
  /** Its maker's recommended sampling with thinking on, if different from Qwen3's (`THINKING_SAMPLING`). */
  thinkingSampling?: ThinkingSampling;
}

/** Sampling recommended for thinking: temperature and top-p, plus a presence penalty if the model needs one. */
export interface ThinkingSampling
{
  temperature: number;
  top_p: number;
  presence_penalty?: number;
}

/** The sampling settings (temperature, top-p, max tokens, penalties, history turns, seed). */
export interface SamplingSettings
{
  temperature: number;
  top_p: number;
  max_tokens: number;
  frequency_penalty: number;
  presence_penalty: number;
  historyTurns: number;
  /** Kept as a string so the input can be blank (= random). */
  seed: string;
}

/** "model": the loaded model judges each answer; "rules": word lists only; "off": no check. */
export type StyleCheckMode = "model" | "rules" | "off";

/** Everything in Settings, saved in the browser. Changes need a migration in storage.ts. */
export interface Settings extends SamplingSettings
{
  model: FamilyKey | "auto";
  precision: Precision | "auto";
  /** After a failed load in Auto mode, Auto never picks a model larger than this. */
  autoCap: FamilyKey | null;
  autoLoad: boolean;
  contextWindow: number;
  systemPrompt: string;
  /** Think toggle: reason step by step before answering (models that support it). */
  thinking: boolean;
  showReasoning: boolean;
  showLogprobs: boolean;
  showStats: boolean;
  showRequest: boolean;
  styleCanned: boolean;
  /** How answers are checked for the ship's-computer style. */
  styleCheck: StyleCheckMode;
  /** If the check fails, let the model rewrite the answer (up to MAX_STYLE_FIXES tries). */
  styleFix: boolean;
  useNotes: boolean;
  /** Summarize exchanges that no longer fit in the context window (one extra model call when needed). */
  summarizeOlder: boolean;
  /** Bring back older exchanges that share words with the new question. */
  recallOlder: boolean;
  /** Run Python code blocks in answers (Pyodide, in a worker) and fix once if they crash. */
  runPython: boolean;
  /** Recheck calculations written in answers with a calculator and fix once if wrong. */
  checkMath: boolean;
  /** Which defaults these settings were saved with (see SETTINGS_VERSION). */
  settingsVersion: number;
}

/** [token text, log probability, top alternatives as [text, logprob]] */
export type TokenInfo = [token: string, logprob: number, alternatives: [string, number][]];

/** Color for a reply's style result: warning or bad. */
export type Tone = "warn" | "bad";

/** Everything saved with an answer besides its text: style result, stats, reasoning, checks, … */
export interface ReplyMeta
{
  tag?: string;
  tone?: Tone;
  stats?: string;
  model?: string;
  request?: string;
  tokens?: TokenInfo[];
  /** The model's <think> reasoning, kept for display only (never resent as history). */
  reasoning?: string;
  /** What the style check did, step by step (shown when hovering the style tag). */
  styleLog?: string[];
  /** Dev mode: the style-check record in IndexedDB, and your ✓/✗ label for this answer. */
  styleRunId?: number;
  styleLabel?: "good" | "bad";
  /** Python check: what each code block did when run (see checks.ts). */
  codeRuns?: CodeRun[];
  /** true: the code crashed and the model's fix works; false: the fix didn't help. Absent: no fix tried. */
  codeFixed?: boolean;
  /** Calculator check of calculations written in the answer (see checks.ts). */
  math?: MathCheck;
  /** The answer before a code or math fix replaced it, kept so the change is never silent. */
  firstAttempt?: string;
  /** Why it was replaced, e.g. "Its code crashed: NameError: name 'totl' is not defined". */
  firstAttemptReason?: string;
}

/** The calculator check's result for one answer. */
export interface MathCheck
{
  checked: number;
  /** Calculations the first answer got wrong. */
  wrong: { expression: string; stated: number; actual: number }[];
  /** After a fix: true if the new answer's calculations all check out. */
  fixed?: boolean;
}

/** A question in the chat. */
export type UserEntry = Extract<ChatEntry, { role: "user" }>;

/** A chat entry: a question, an answer (with its details), or a note. */
export type ChatEntry =
  /** `unanswered`: the model couldn't reply (none loaded, or an error); the UI offers "Ask again". */
  /** `content` is what was typed; `attachments` are large pastes sent after it (see attachments.ts). */
  | { role: "user"; content: string; unanswered?: boolean; attachments?: Attachment[]; summarized?: boolean }
  | { role: "assistant"; content: string; meta?: ReplyMeta; codeEdits?: CodeEdits; editRuns?: EditRuns }
  | { role: "note"; content: string; danger?: boolean };

/**
 * Code you edited in an answer, by code-block number (as a string key, since it's saved as JSON).
 * The answer's text stays as the model wrote it; the model doesn't see these edits.
 */
export type CodeEdits = Record<string, string>;

/** The last run of each edited block, by block number, so its output is still there after a reload. */
export type EditRuns = Record<string, CodeRun>;

/** Everything saved in the browser: settings, notes, chat, ↑ history, and the long-chat summary. */
export interface AppState
{
  settings: Settings;
  notes: string[];
  chat: ChatEntry[];
  /** Everything sent from the input box (questions and /commands), oldest first, for ↑/↓. */
  inputHistory: string[];
  /** Running summary of exchanges that no longer fit in the context window (see context.ts). */
  digest?: string;
}

/** A message in the format WebLLM's OpenAI-style API expects. */
export interface ChatMessage
{
  role: "system" | "user" | "assistant";
  content: string;
}

/** What the browser reports about the device, or that WebGPU isn't available. */
export type DeviceInfo =
  | { webgpu: false }
  | {
    webgpu: true;
    /** GPU supports 16-bit float shaders; required for q4f16 models. */
    f16: boolean;
    maxBufferMB: number;
    /** Software (CPU) WebGPU implementation: works, but very slow. */
    fallback: boolean;
    gpu: string;
    /** navigator.deviceMemory: Chromium only, rounded, capped at 8. */
    ramGB: number | undefined;
    cores: number | undefined;
    mobile: boolean;
  };

declare global
{
  /** Set up by the early browser check in index.html. */
  interface Window
  {
    /** True once the app's code has loaded (main.ts). */
    cqStarted?: boolean;
    /** Shows the full-page "browser not supported" message: no WebGPU, no usable GPU, or the app failed to start. */
    cqUnsupported?: (reason: "no-webgpu" | "no-gpu" | "failed") => void;
  }
}
