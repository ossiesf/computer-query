/**
 * Builds what is sent to the model. Pure functions.
 *
 * @module
 */
import { messageForModel } from "./attachments";
import { ANSWER_REMINDER, SAMPLING_DEFAULTS, SHIP_COMPUTER_PROMPT, THINKING_SAMPLING } from "./config";
import type { PreviousTurn } from "./respond";
import type { ChatEntry, ChatMessage, Settings } from "./types";

/** The system prompt, with stored notes appended when enabled. */
export function buildSystemPrompt(settings: Settings, notes: readonly string[]): string
{
  const prompt = settings.systemPrompt.trim();

  if (!settings.useNotes || notes.length === 0) return prompt;

  const noteLines = notes.map((note) => `- ${note}`).join("\n");
  const notesBlock = `Stored notes about the user (apply when relevant, do not recite unprompted):\n${noteLines}`;

  return prompt ? `${prompt}\n\n${notesBlock}` : notesBlock;
}

/**
 * System prompt + the last `historyTurns` exchanges + the new question.
 * The model keeps nothing between requests; this list is everything it sees.
 */
export function buildMessages(
  settings: Settings,
  notes: readonly string[],
  history: readonly ChatEntry[],
  question: string,
): ChatMessage[]
{
  // Unanswered questions are left out, so the model never sees two questions in a row.
  const turns = history.filter(
    (entry): entry is Extract<ChatEntry, { role: "user" | "assistant" }> =>
      (entry.role === "user" && !entry.unanswered) || entry.role === "assistant",
  );
  const recent = settings.historyTurns > 0 ? turns.slice(-settings.historyTurns * 2) : [];
  const withReminder = questionForModel(settings, question);

  // An empty system prompt is left out entirely, not sent as a blank message.
  const system = buildSystemPrompt(settings, notes);

  return [
    ...(system ? [{ role: "system" as const, content: system }] : []),
    ...recent.map((entry) => ({ role: entry.role, content: entry.role === "user" ? messageForModel(entry.content, entry.attachments) : entry.content })),
    { role: "user", content: withReminder },
  ];
}

/** The new question as sent: with the format reminder when the ship's-computer prompt is on. */
export function questionForModel(settings: Settings, question: string): string
{
  // The reminder goes with the ship's-computer prompt only, so a custom prompt is never overridden.
  return settings.systemPrompt === SHIP_COMPUTER_PROMPT ? `${question}\n\n${ANSWER_REMINDER}` : question;
}

/** The last question that got an answer, with that answer; null if there is none. Used by the repeat guard. */
export function lastAnsweredTurn(history: readonly ChatEntry[]): PreviousTurn | null
{
  for (let i = history.length - 1; i > 0; i--)
  {
    const answer = history[i];
    const question = history[i - 1];

    if (answer.role === "assistant" && question.role === "user" && !question.unanswered)
    {
      return { question: question.content, answer: answer.content };
    }
  }

  return null;
}

/** The sampling settings in the form WebLLM's API takes. */
export interface SamplingParams
{
  temperature: number;
  top_p: number;
  max_tokens: number;
  frequency_penalty: number;
  presence_penalty: number;
  seed?: number;
}

/**
 * Sampling settings for a request; the seed is only sent when it's a whole number. With `thinking`
 * on and Temperature and Top-p still at their defaults, Qwen's recommended thinking values are used
 * (`THINKING_SAMPLING`); values you set yourself are always respected.
 */
export function samplingParams(settings: Settings, thinking = false): SamplingParams
{
  const atDefaults = settings.temperature === SAMPLING_DEFAULTS.temperature && settings.top_p === SAMPLING_DEFAULTS.top_p;
  const { temperature, top_p } = thinking && atDefaults ? THINKING_SAMPLING : settings;
  const params: SamplingParams = {
    temperature,
    top_p,
    max_tokens: settings.max_tokens,
    frequency_penalty: settings.frequency_penalty,
    presence_penalty: settings.presence_penalty,
  };
  const seed = Number.parseInt(settings.seed, 10);

  if (Number.isInteger(seed)) params.seed = seed;

  return params;
}
