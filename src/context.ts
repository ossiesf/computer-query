/**
 * What the model sees on each question, within its context window. Pure; no DOM.
 *
 * 1. Recent exchanges are sent in full, newest first, until a token budget is used up
 * (and at most `historyTurns`). Pasted text is only re-sent in full for the latest exchange.
 * 2. Exchanges that no longer fit are summarized into a running digest (see summaryRequest),
 * which is sent in the system message.
 * 3. Up to two older exchanges that share words with the new question are brought back in full.
 *
 * @module
 */
import { estimateTokens, messageForModel, type Attachment } from "./attachments";
import type { ChatEntry, ChatMessage, DeviceInfo, ModelFamily, UserEntry } from "./types";

// ---------- Context window size ----------

/** Context window choices in Settings. */
export const CONTEXT_OPTIONS = [2048, 4096, 8192, 16384, 32768] as const;

/** Devices that can't afford a large window (phones, software GPUs, ≤4 GB RAM) get at most this. */
export const SMALL_DEVICE_CONTEXT = 4096;

/** The context window to load, and why it's smaller than the setting if it is. */
export interface ContextChoice
{
  tokens: number;
  /** Why it's smaller than the setting, if it is. */
  reason?: string;
}

/** The window actually loaded: the setting, capped by what the model was trained for and the device. */
export function effectiveContext(setting: number, family: Pick<ModelFamily, "name" | "maxContext">, device: DeviceInfo): ContextChoice
{
  if (setting > family.maxContext)
  {
    return { tokens: family.maxContext, reason: `${family.name} supports up to ${family.maxContext.toLocaleString()} tokens in the browser` };
  }

  const smallDevice = !device.webgpu || device.mobile || device.fallback || (device.ramGB !== undefined && device.ramGB <= 4);

  if (smallDevice && setting > SMALL_DEVICE_CONTEXT)
  {
    return { tokens: SMALL_DEVICE_CONTEXT, reason: "kept small to fit this device's memory" };
  }

  return { tokens: setting };
}

// ---------- Exchanges ----------

/** A question that got an answer, with its position in the chat (0 = first). */
export interface Exchange
{
  index: number;
  user: UserEntry;
  answer: string;
}

/** The chat as question/answer pairs. Unanswered questions and notes are left out. */
export function toExchanges(history: readonly ChatEntry[]): Exchange[]
{
  const exchanges: Exchange[] = [];

  for (let i = 0; i < history.length - 1; i++)
  {
    const user = history[i];
    const answer = history[i + 1];

    if (user.role === "user" && !user.unanswered && answer.role === "assistant")
    {
      exchanges.push({ index: exchanges.length, user, answer: answer.content });
    }
  }

  return exchanges;
}

/** Pasted text in older turns is replaced by a short stub, so a big paste isn't re-sent every time. */
export function stubAttachments(attachments: readonly Attachment[] = []): Attachment[]
{
  return attachments.map((a) => ({
    name: a.name,
    text: `[${a.text.length.toLocaleString()} characters, sent with this question earlier; not repeated]`,
  }));
}

function exchangeMessages(exchange: Exchange, fullAttachments: boolean): ChatMessage[]
{
  const { content, attachments } = exchange.user;
  const pasted = fullAttachments ? attachments : stubAttachments(attachments);

  return [
    { role: "user", content: messageForModel(content, pasted) },
    { role: "assistant", content: exchange.answer },
  ];
}

/** Per-message overhead of the chat template (role markers), roughly. */
const MESSAGE_OVERHEAD = 6;

function messagesTokens(messages: readonly ChatMessage[]): number
{
  return messages.reduce((sum, m) => sum + estimateTokens(m.content) + MESSAGE_OVERHEAD, 0);
}

// ---------- Packing ----------

/** Everything the packer needs to decide what the model sees. */
export interface PackInput
{
  /** System prompt with notes, or "" for none. */
  system: string;
  /** Running summary of earlier exchanges, if any. */
  digest?: string;
  history: readonly ChatEntry[];
  /** The new question as the model will get it (with pasted text and any reminder). */
  question: string;
  contextTokens: number;
  /** Room kept free for the answer (max_tokens, plus the reasoning budget when thinking). */
  answerTokens: number;
  /** At most this many recent exchanges (the "History turns" setting). */
  maxTurns: number;
  recall: boolean;
}

/** The packed request, and what went into it (for the facts table and the summary step). */
export interface PackResult
{
  messages: ChatMessage[];
  /** Exchanges sent in full as recent history. */
  recent: number[];
  /** Older exchanges brought back because they share words with the question. */
  recalled: number[];
  /** Exchanges not sent in full (some may be recalled). */
  dropped: number[];
  digestSent: boolean;
  estimatedTokens: number;
}

/** Either the packed request, or (when the question alone can't fit) the sizes to explain why. */
export type PackOutcome = { ok: true; result: PackResult } | { ok: false; neededTokens: number; availableTokens: number };

/** Share of the window kept free as a margin, because tokens are estimated from characters. */
export const SAFETY_MARGIN = 0.1;

/** Share of the history budget held back for recalled exchanges, when there are older ones to recall. */
export const RECALL_SHARE = 0.2;

/**
 * Builds the request for one question: system message (prompt, notes, summary), recalled older
 * exchanges, recent exchanges newest-first within the token budget, then the question.
 * Returns `ok: false` if the question alone doesn't fit.
 */
export function packContext(input: PackInput): PackOutcome
{
  // The system message carries the prompt, notes and the summary of earlier exchanges.
  const digest = input.digest?.trim();
  const system = [input.system.trim(), digest ? `${DIGEST_HEADING}\n${digest}` : ""].filter(Boolean).join("\n\n");
  const systemMessages: ChatMessage[] = system ? [{ role: "system", content: system }] : [];
  const question: ChatMessage = { role: "user", content: input.question };

  // Budget for history: the window minus the answer, a margin, the system message and the question.
  const fixed = messagesTokens([...systemMessages, question]);
  const available = input.contextTokens - input.answerTokens - Math.ceil(input.contextTokens * SAFETY_MARGIN);
  const budget = available - fixed;

  if (budget < 0) return { ok: false, neededTokens: fixed, availableTokens: available };

  const exchanges = toExchanges(input.history);

  // Recent exchanges, newest first; then, if anything was left out, try again holding room for recall.
  let pick = pickRecent(exchanges, budget, input.maxTurns);
  let recalled: Exchange[] = [];

  if (input.recall && pick.dropped.length > 0)
  {
    const recallBudget = Math.floor(budget * RECALL_SHARE);
    const narrower = pickRecent(exchanges, budget - recallBudget, input.maxTurns);
    const candidates = rankByOverlap(narrower.dropped, input.question).slice(0, MAX_RECALLED);

    recalled = fitWithin(candidates, budget - narrower.used);
    if (recalled.length > 0) pick = narrower;
  }

  // Oldest first, so the model reads the chat in order.
  const recalledInOrder = [...recalled].sort((a, b) => a.index - b.index);
  const newest = exchanges.at(-1)?.index;
  const history = [...recalledInOrder, ...pick.recent].flatMap((e) => exchangeMessages(e, e.index === newest));
  const messages = [...systemMessages, ...history, question];

  return {
    ok: true,
    result: {
      messages,
      recent: pick.recent.map((e) => e.index),
      recalled: recalledInOrder.map((e) => e.index),
      dropped: pick.dropped.map((e) => e.index),
      digestSent: Boolean(digest),
      estimatedTokens: messagesTokens(messages),
    },
  };
}

function pickRecent(exchanges: readonly Exchange[], budget: number, maxTurns: number): { recent: Exchange[]; dropped: Exchange[]; used: number }
{
  const recent: Exchange[] = [];
  const newest = exchanges.at(-1)?.index;
  let used = 0;

  for (let i = exchanges.length - 1; i >= 0 && recent.length < maxTurns; i--)
  {
    const cost = messagesTokens(exchangeMessages(exchanges[i], exchanges[i].index === newest));

    if (used + cost > budget) break;
    used += cost;
    recent.unshift(exchanges[i]);
  }

  const firstKept = recent[0]?.index ?? exchanges.length;

  return { recent, dropped: exchanges.slice(0, firstKept), used };
}

function fitWithin(candidates: readonly Exchange[], budget: number): Exchange[]
{
  const chosen: Exchange[] = [];
  let used = 0;

  for (const exchange of candidates)
  {
    const cost = messagesTokens(exchangeMessages(exchange, false));

    if (used + cost <= budget)
    {
      chosen.push(exchange);
      used += cost;
    }
  }

  return chosen;
}

// ---------- Recall ----------

export const MAX_RECALLED = 2;

/** An older exchange must share at least this many distinct meaningful words with the question. */
export const MIN_SHARED_WORDS = 2;

const STOPWORDS = new Set(
  ("the and for are but not you your with this that what how why when where which who can could would should " +
    "from into about there their them then than have has had was were will just like also some any all its it's " +
    "does did doing make made use using used get got want need please thanks thank one two more most very really " +
    "here only other such each well even much many these those they our out over again same still been being").split(" "),
);

/** The meaningful words in a text (lowercase, 3+ letters, common words removed), for recall. */
export function contentWords(text: string): Set<string>
{
  const words = text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];

  return new Set(words.filter((w) => w.length >= 3 && !STOPWORDS.has(w)));
}

/**
 * Older exchanges ranked by how many words they share with the question, rarer words counting more.
 * Only exchanges sharing at least MIN_SHARED_WORDS words are returned.
 */
export function rankByOverlap(exchanges: readonly Exchange[], question: string): Exchange[]
{
  const wanted = contentWords(question);
  const wordsOf = exchanges.map((e) => contentWords(`${e.user.content} ${e.answer}`));

  // How many exchanges each word appears in: rarer words are better evidence.
  const documentCount = new Map<string, number>();

  for (const words of wordsOf)
  {
    for (const w of words) documentCount.set(w, (documentCount.get(w) ?? 0) + 1);
  }

  const scored = exchanges.map((exchange, i) =>
  {
    const shared = [...wanted].filter((w) => wordsOf[i].has(w));
    const score = shared.reduce((sum, w) => sum + Math.log(1 + exchanges.length / documentCount.get(w)!), 0);

    return { exchange, shared: shared.length, score };
  });

  return scored
    .filter((s) => s.shared >= MIN_SHARED_WORDS)
    .sort((a, b) => b.score - a.score || b.exchange.index - a.exchange.index)
    .map((s) => s.exchange);
}

// ---------- Summary of dropped exchanges ----------

export const DIGEST_HEADING = "Summary of earlier conversation (older messages not shown in full):";

/** Summarize at most this many exchanges per run, so the summary request stays small. */
export const MAX_TO_SUMMARIZE = 8;

/** Each exchange is cut to this many characters (per side) in the summary request. */
const SUMMARY_EXCERPT_CHARS = 1200;

export const SUMMARY_SYSTEM_PROMPT = [
  "You maintain a short running summary of a conversation between a user and an assistant.",
  "Update the summary with the new exchanges. Keep: what the user is working on, facts and preferences they stated,",
  "decisions, results, and open questions. Drop small talk. Do not add anything that isn't in the text.",
  "Write at most 8 short lines, plain text, no heading.",
].join(" ");

/** Exchanges that were dropped from the window and aren't in the summary yet, oldest first. */
export function toSummarize(history: readonly ChatEntry[], dropped: readonly number[]): Exchange[]
{
  const droppedSet = new Set(dropped);

  return toExchanges(history)
    .filter((e) => droppedSet.has(e.index) && !e.user.summarized)
    .slice(0, MAX_TO_SUMMARIZE);
}

/** The request asking the model to update the running summary with exchanges that fell out of the window. */
export function summaryRequest(previousDigest: string | undefined, exchanges: readonly Exchange[]): ChatMessage[]
{
  const excerpt = (text: string) => (text.length > SUMMARY_EXCERPT_CHARS ? `${text.slice(0, SUMMARY_EXCERPT_CHARS)} […]` : text);
  const transcript = exchanges
    .map((e) => `User: ${excerpt(messageForModel(e.user.content, stubAttachments(e.user.attachments)))}\nAssistant: ${excerpt(e.answer)}`)
    .join("\n\n");
  const previous = previousDigest?.trim() ? `Current summary:\n${previousDigest.trim()}\n\n` : "Current summary: (none yet)\n\n";

  return [
    { role: "system", content: SUMMARY_SYSTEM_PROMPT },
    { role: "user", content: `${previous}New exchanges to add:\n\n${transcript}\n\nUpdated summary:` },
  ];
}

/** Cleans the model's summary: trims it, drops a heading it may add, and caps its length. */
export function cleanDigest(text: string): string
{
  return text
    .replace(/^\s*(updated\s+)?summary\s*:\s*/i, "")
    .trim()
    .slice(0, 2000);
}

/** A new running summary, and the exchanges it now covers. */
export interface DigestUpdate
{
  digest: string;
  exchanges: Exchange[];
}

/**
 * Folds exchanges that fell out of the window into the running summary. Returns null when there's
 * nothing new to summarize. Throws if the model fails or returns nothing, so the caller keeps the old summary.
 */
export async function updateDigest(
  history: readonly ChatEntry[],
  dropped: readonly number[],
  previous: string | undefined,
  summarize: (messages: ChatMessage[]) => Promise<string>,
): Promise<DigestUpdate | null>
{
  const exchanges = toSummarize(history, dropped);

  if (exchanges.length === 0) return null;

  const digest = cleanDigest(await summarize(summaryRequest(previous, exchanges)));

  if (!digest) throw new Error("empty summary");

  return { digest, exchanges };
}

// ---------- Describing what was sent ----------

/** One line for the reply's details, e.g. "Context: 12 recent exchanges · summary · 1 recalled · ~9.8k of 16k tokens". */
export function describeContext(result: PackResult, contextTokens: number): string
{
  const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(n));
  const parts = [`${result.recent.length} recent exchange${result.recent.length === 1 ? "" : "s"}`];

  if (result.digestSent) parts.push("summary of earlier ones");
  if (result.recalled.length) parts.push(`${result.recalled.length} older one${result.recalled.length === 1 ? "" : "s"} recalled`);
  parts.push(`~${k(result.estimatedTokens)} of ${k(contextTokens)} tokens`);

  return `Context: ${parts.join(" · ")}`;
}
