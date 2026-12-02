/**
 * The logic behind the Compare page: two speakers, A (the default settings) and B (settings you
 * choose), answering side by side or talking to each other, optionally bickering. Builds each
 * speaker's messages and sampling, decides whose turn it is, and keeps the page's saved settings
 * valid. Pure: no DOM, no model.
 *
 * @module
 */
import { SAMPLING_DEFAULTS, THINKING_SAMPLING } from "../config";
import type { SamplingParams } from "../conversation";
import { isFamilyKey } from "../models";
import type { ChatMessage, FamilyKey } from "../types";

/** The two speakers. A always uses the defaults; B uses the settings on the page. */
export type Speaker = "A" | "B";

/** One speaker's settings: sampling, Think, and an optional system prompt. */
export interface SpeakerSettings
{
  temperature: number;
  top_p: number;
  max_tokens: number;
  frequency_penalty: number;
  presence_penalty: number;
  /** Reason before answering (Qwen3 models only). */
  thinking: boolean;
  /** Instructions sent before everything else; "" for none. */
  systemPrompt: string;
}

/** Everything the Compare page saves (separately from the chat's settings). */
export interface CompareSettings
{
  version: number;
  b: SpeakerSettings;
  /** Turns in a conversation, counting both speakers. */
  turns: number;
  /** Playful disagreement in conversations. */
  bicker: boolean;
  /** The model both speakers use: the chat's current model, or one picked on this page only. */
  model: "chat" | FamilyKey;
}

/** One line of a conversation. */
export interface Turn
{
  speaker: Speaker;
  text: string;
}

/** The version of the saved Compare settings; bump it with a migration in `cleanCompareSettings`. */
export const COMPARE_VERSION = 1;

/** Speaker A: exactly the chat's defaults, no system prompt. */
export const SPEAKER_DEFAULTS: SpeakerSettings = {
  temperature: SAMPLING_DEFAULTS.temperature,
  top_p: SAMPLING_DEFAULTS.top_p,
  max_tokens: 300,
  frequency_penalty: SAMPLING_DEFAULTS.frequency_penalty,
  presence_penalty: SAMPLING_DEFAULTS.presence_penalty,
  thinking: false,
  systemPrompt: "",
};

/** The Compare page's starting settings: B starts the same as A, so the first change you make is the only difference. */
export const COMPARE_DEFAULTS: CompareSettings = { version: COMPARE_VERSION, b: { ...SPEAKER_DEFAULTS }, turns: 4, bicker: false, model: "chat" };

/** Turns allowed in one conversation. */
export const TURN_LIMITS = { min: 2, max: 10 } as const;

/** Ready-made system prompts for B, to see what instructions do. */
export const PRESETS: readonly { name: string; prompt: string }[] = [
  { name: "None", prompt: "" },
  { name: "Explain like I'm 10", prompt: "Explain things the way you would to a curious 10-year-old: short sentences, everyday words, one simple example." },
  { name: "Terse", prompt: "Answer in at most two sentences. No lists, no headings." },
  { name: "Socratic tutor", prompt: "Don't give the answer directly. Ask one guiding question that helps the person work it out, then give a small hint." },
  { name: "Pirate", prompt: "Answer correctly, but talk like a friendly pirate." },
];

/** Names shown in bicker mode, so the two sound like characters. */
export const BICKER_NAMES: Record<Speaker, string> = { A: "Ada", B: "Bix" };

/** The sampling sent for one speaker; with Think on and defaults untouched, Qwen's thinking values (see conversation.ts). */
export function paramsFor(settings: SpeakerSettings): SamplingParams
{
  const atDefaults = settings.temperature === SAMPLING_DEFAULTS.temperature && settings.top_p === SAMPLING_DEFAULTS.top_p;
  const { temperature, top_p } = settings.thinking && atDefaults ? THINKING_SAMPLING : settings;

  return {
    temperature,
    top_p,
    max_tokens: settings.max_tokens,
    frequency_penalty: settings.frequency_penalty,
    presence_penalty: settings.presence_penalty,
  };
}

/** Side by side: the speaker's system prompt (if any) and the question. */
export function questionMessages(settings: SpeakerSettings, question: string): ChatMessage[]
{
  return [...systemMessage(settings.systemPrompt), { role: "user", content: question }];
}

/** Whose turn is next: A starts, then they alternate. */
export function nextSpeaker(transcript: readonly Turn[]): Speaker
{
  return transcript.length % 2 === 0 ? "A" : "B";
}

/**
 * A conversation turn for `speaker`. Each speaker sees its own earlier lines as its replies and the
 * other's as messages to it, so the model plays one side. The system message sets the topic and the
 * rules; in bicker mode it also gives a stubborn, playful character. B's own system prompt is added
 * after, so a preset like "Pirate" still applies.
 */
export function turnMessages(speaker: Speaker, settings: SpeakerSettings, topic: string, transcript: readonly Turn[], bicker: boolean): ChatMessage[]
{
  const other: Speaker = speaker === "A" ? "B" : "A";
  const me = bicker ? BICKER_NAMES[speaker] : `Speaker ${speaker}`;
  const them = bicker ? BICKER_NAMES[other] : `Speaker ${other}`;
  const rules = bicker
    ? `You are ${me}, debating ${them} about: ${topic}. You're stubborn and playful. Disagree with ${them}'s last point and defend your own view with one reason or example. `
      + "Tease the argument, never the person: no insults, no profanity, nothing mean about real people. Stay on the topic. Reply in 2–4 sentences. Don't write the other side's lines."
    : `You are ${me}, talking with ${them} about: ${topic}. Respond to what ${them} just said and add one new idea or question. Reply in 2–4 sentences. Don't write the other side's lines.`;
  const lines: ChatMessage[] = transcript.map((turn) => ({ role: turn.speaker === speaker ? "assistant" : "user", content: turn.text }));

  // A opens, so A's side always starts with the request to begin; then the chat alternates user/assistant for both speakers.
  if (speaker === "A") lines.unshift({ role: "user", content: `Start the conversation about: ${topic}` });

  return [{ role: "system", content: [rules, settings.systemPrompt].filter(Boolean).join("\n\n") }, ...lines];
}

/** Saved Compare settings, with anything missing or out of range replaced by the defaults. */
export function cleanCompareSettings(saved: unknown): CompareSettings
{
  const data = (saved && typeof saved === "object" ? saved : {}) as Partial<CompareSettings>;
  const b = (data.b && typeof data.b === "object" ? data.b : {}) as Partial<SpeakerSettings>;
  const num = (value: unknown, fallback: number, min: number, max: number): number =>
    (typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback);

  return {
    version: COMPARE_VERSION,
    b: {
      temperature: num(b.temperature, SPEAKER_DEFAULTS.temperature, 0, 2),
      top_p: num(b.top_p, SPEAKER_DEFAULTS.top_p, 0.05, 1),
      max_tokens: Math.round(num(b.max_tokens, SPEAKER_DEFAULTS.max_tokens, 16, 2048)),
      frequency_penalty: num(b.frequency_penalty, SPEAKER_DEFAULTS.frequency_penalty, 0, 2),
      presence_penalty: num(b.presence_penalty, SPEAKER_DEFAULTS.presence_penalty, 0, 2),
      thinking: typeof b.thinking === "boolean" ? b.thinking : SPEAKER_DEFAULTS.thinking,
      systemPrompt: typeof b.systemPrompt === "string" ? b.systemPrompt.slice(0, 2000) : "",
    },
    turns: Math.round(num(data.turns, COMPARE_DEFAULTS.turns, TURN_LIMITS.min, TURN_LIMITS.max)),
    bicker: typeof data.bicker === "boolean" ? data.bicker : false,
    model: data.model === "chat" || isFamilyKey(data.model) ? data.model : "chat",
  };
}

/** A system message, or nothing when the prompt is empty. */
function systemMessage(prompt: string): ChatMessage[]
{
  return prompt.trim() ? [{ role: "system", content: prompt }] : [];
}
