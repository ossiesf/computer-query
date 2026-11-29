/**
 * The facts shown under a reply as a small two-column table (label | value), built from the
 * reply's saved tag, stats and log. Works for replies saved by older versions too. Pure; no DOM.
 *
 * @module
 */
import { describeRuns } from "./checks";
import type { ReplyMeta, Tone } from "./types";

/** One row of the facts table under a reply. */
export interface Fact
{
  label: string;
  value: string;
  /** Colors the value (style results). */
  tone?: Tone;
  /** The style row gets the step-by-step log as a tooltip. */
  isStyle?: boolean;
}

/** "prompt 81 tok · output 217 tok · 24.5 tok/s · first token 0.25s" → its numbers. */
export function parseStats(stats: string): { prompt?: string; output?: string; speed?: string; firstToken?: string }
{
  return {
    prompt: stats.match(/prompt (\d+) tok/)?.[1],
    output: stats.match(/output (\d+) tok/)?.[1],
    speed: stats.match(/([\d.?]+) tok\/s/)?.[1],
    firstToken: stats.match(/first token ([\d.?]+)s/)?.[1],
  };
}

/**
 * The rows of a reply's facts table: model, style, think, stop/repeat, tokens, speed, code and math checks, context.
 */
export function replyFacts(meta: ReplyMeta, options: { showStats: boolean; modelName?: string }): Fact[]
{
  const facts: Fact[] = [];

  if (options.modelName) facts.push({ label: "Model", value: options.modelName });

  // The tag: "style: ok · thinking", "stopped", "style: not checked · answered again (repeat)", …
  for (const part of (meta.tag ?? "").split(" · ").filter(Boolean))
  {
    // The style check is off by default, so "not checked" isn't worth a row.
    if (part === "style: not checked") continue;

    if (part.startsWith("style: ")) facts.push({ label: "Style", value: part.slice("style: ".length), tone: meta.tone, isStyle: true });
    else if (part === "thinking") facts.push({ label: "Think", value: "on" });
    else if (part === "stopped") facts.push({ label: "Stopped", value: "yes, partial answer" });
    else if (part === "answered again (repeat)") facts.push({ label: "Repeat", value: "copied the last answer, so asked again" });
    else facts.push({ label: "Note", value: part });
  }

  if (options.showStats && meta.stats)
  {
    const s = parseStats(meta.stats);

    if (s.prompt) facts.push({ label: "Prompt", value: `${Number(s.prompt).toLocaleString()} tokens` });
    if (s.output) facts.push({ label: "Answer", value: `${Number(s.output).toLocaleString()} tokens` });
    if (s.speed) facts.push({ label: "Speed", value: `${s.speed} tokens/s` });
    if (s.firstToken) facts.push({ label: "First word", value: `after ${s.firstToken} s` });
  }

  // The checks: did the code run, did the math check out.
  if (meta.codeRuns?.length) facts.push({ label: "Code", value: describeRuns(meta.codeRuns, meta.codeFixed), tone: meta.codeFixed === false ? "warn" : undefined });

  if (meta.math?.checked)
  {
    const { checked, wrong, fixed } = meta.math;
    const value = wrong.length === 0 ? `${checked} checked ✓` : fixed ? `${wrong.length} corrected (calculator)` : `${wrong.length} wrong; fix didn't help`;

    facts.push({ label: "Math", value, tone: wrong.length && !fixed ? "warn" : undefined });
  }

  // What was sent ("Context: 12 recent exchanges · … · ~9.8k of 16.4k tokens").
  const context = meta.styleLog?.find((line) => line.startsWith("Context: "));

  if (options.showStats && context) facts.push({ label: "Context", value: context.slice("Context: ".length) });

  return facts;
}
