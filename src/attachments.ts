/**
 * Pasted attachments: a large paste goes into a chip above the input instead of the text box.
 * The model gets the typed query followed by each pasted text, clearly marked. Pure; no DOM.
 *
 * @module
 */

/** A paste at least this long (characters)… */
export const ATTACH_MIN_CHARS = 1000;

/** …or with at least this many lines becomes an attachment. Typing never does. */
export const ATTACH_MIN_LINES = 15;

/** A large paste waiting to be sent, or sent with a question. */
export interface Attachment
{
  /** Shown on the chip, e.g. "Pasted text 1". */
  name: string;
  text: string;
  /** Made by the app ("Ask about this error": your own code and its error), not pasted from elsewhere. */
  fromApp?: true;
}

/**
 * True if any attachment was pasted in (not made by the app). Pasted text can carry instructions
 * aimed at the model (prompt injection), so code in the answer isn't run automatically.
 */
export function hasPastedText(attachments: readonly Attachment[] | undefined): boolean
{
  return (attachments ?? []).some((a) => !a.fromApp);
}

/** True if a paste is big enough to become an attachment chip instead of text in the box. */
export function shouldAttach(pasted: string): boolean
{
  return pasted.length >= ATTACH_MIN_CHARS || lineCount(pasted) >= ATTACH_MIN_LINES;
}

/** Number of lines, ignoring trailing blank lines. */
export function lineCount(text: string): number
{
  return text.replace(/\n+$/, "").split("\n").length;
}

/** Rough token count (~3.5 characters per token for English and code). Only used for warnings. */
export function estimateTokens(text: string): number
{
  return Math.ceil(text.length / 3.5);
}

/** "48 lines · 2.3k characters" */
export function describeSize(text: string): string
{
  const lines = lineCount(text);
  const chars = text.length >= 1000 ? `${(text.length / 1000).toFixed(1)}k` : String(text.length);

  return `${lines} line${lines === 1 ? "" : "s"} · ${chars} characters`;
}

/**
 * True when the attachments alone would fill most of the model's context window, so the model
 * may fail or forget the start. Leaves room for the question, history and the answer.
 */
export function tooLongForContext(attachments: readonly Attachment[], contextTokens: number): boolean
{
  const tokens = attachments.reduce((sum, a) => sum + estimateTokens(a.text), 0);

  return tokens > contextTokens * 0.75;
}

/** What the model receives: the query, then each pasted text between clear markers. */
export function messageForModel(query: string, attachments: readonly Attachment[] = []): string
{
  if (attachments.length === 0) return query;

  const blocks = attachments.map((a) => `--- ${a.name} ---\n${a.text.replace(/\n+$/, "")}\n--- End of ${a.name} ---`);

  return [query.trim(), ...blocks].filter(Boolean).join("\n\n");
}

/** Keeps only well-formed attachments from saved data. */
export function cleanAttachments(value: unknown): Attachment[] | undefined
{
  if (!Array.isArray(value)) return undefined;

  const valid = value.filter(
    (a): a is Attachment => typeof a === "object" && a !== null && typeof a.name === "string" && typeof a.text === "string",
  );

  return valid.length ? valid.map(({ name, text, fromApp }) => ({ name, text, ...(fromApp === true ? { fromApp } : {}) })) : undefined;
}
