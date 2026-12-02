/**
 * Checks an answer with tools, then lets the model fix it once:
 * - **Python:** which code blocks to run, and what to tell the model when one crashes. Running
 *   happens in a worker (`python/pythonRunner.ts`); this module only decides.
 * - **Math:** finds calculations written in an answer ("17 × 23 = 381") and recomputes them with a
 *   small, safe parser (no eval: only numbers, + − × ÷ ^ %, parentheses and a few functions).
 * - **checkAnswer:** the scripted check that runs both after each answer.
 * Pure: no DOM; the runner and the model are passed in.
 *
 * @module
 */
import { parseMarkdown, type Block } from "./markdown";
import type { Attachment } from "./attachments";
import type { CodeEdits, MathCheck } from "./types";

// ---------- Python ----------

export const PYTHON_LANGS = new Set(["python", "py", "python3"]);

/** Longest a run may take before it's stopped. */
export const RUN_TIMEOUT_MS = 5000;

/** Output kept per block (a loop printing a million lines shouldn't fill the chat). */
export const MAX_OUTPUT_CHARS = 4000;

/** What happened when a block was run: printed fine, crashed, ran too long, wasn't run, or needs a missing package. */
export type RunStatus = "ok" | "error" | "timeout" | "skipped" | "unsupported";

/** The result of running one code block, saved with the reply so the output can be shown again. */
export interface CodeRun
{
  /** Position among all code blocks in the answer, in reading order (0 = first). */
  block: number;
  status: RunStatus;
  output: string;
  /** The error's last lines, for "error". */
  error?: string;
  /** Why it wasn't run ("skipped"), or which package is missing ("unsupported"). */
  note?: string;
  ms?: number;
  /** How many Python blocks above it ran first in the same session (so it could use what they defined). */
  after?: number;
}

/** A code block found in an answer: its number, language and code. */
export interface CodeBlockRef
{
  block: number;
  lang: string;
  code: string;
}

/** A question about code that failed, ready for the input box: what to ask, and the code and error as an attachment. */
export interface ErrorReport
{
  question: string;
  attachment: Attachment;
}

/**
 * Builds "Ask about this error": the question and an attachment with the code as it was run
 * (your edits included) and what went wrong. Only for crashes and timeouts.
 */
export function errorReport(code: string, lang: string, run: CodeRun): ErrorReport
{
  const timedOut = run.status === "timeout";
  const question = timedOut
    ? "My code ran for more than 5 seconds and was stopped. Why, and how do I fix it?"
    : "My code crashed. What's wrong, and how do I fix it?";
  const parts = ["```" + (lang || "python"), code.replace(/\n+$/, ""), "```"];

  if (run.output.trim()) parts.push("", "It printed:", run.output.replace(/\n+$/, ""));

  parts.push("", timedOut ? "It was stopped after 5 seconds." : `Error:\n${run.error ?? "(no message)"}`);

  return { question, attachment: { name: timedOut ? "My code (timed out)" : "My code and error", text: parts.join("\n"), fromApp: true } };
}

/** The blocks with your edits in place of the model's code (see `CodeEdits`). */
export function withEdits(blocks: readonly CodeBlockRef[], edits: CodeEdits | undefined): CodeBlockRef[]
{
  return blocks.map((b) => (edits?.[b.block] === undefined ? b : { ...b, code: edits[b.block] }));
}

/** Every code block in reading order, including ones inside lists and quotes. */
export function codeBlocks(answer: string): CodeBlockRef[]
{
  const found: CodeBlockRef[] = [];

  const walk = (blocks: Block[]) =>
  {
    for (const b of blocks)
    {
      if (b.kind === "code") found.push({ block: found.length, lang: b.lang.toLowerCase(), code: b.code });
      else if (b.kind === "list") b.items.forEach(walk);
      else if (b.kind === "quote") walk(b.blocks);
    }
  };

  walk(parseMarkdown(answer));

  return found;
}

/** The Python code blocks in an answer (python, py, python3), in reading order. */
export function pythonBlocks(answer: string): CodeBlockRef[]
{
  return codeBlocks(answer).filter((b) => PYTHON_LANGS.has(b.lang));
}

/** Code that can't run here gets a reason instead of a misleading error. */
export function skipReason(code: string): string | null
{
  if (/\binput\s*\(/.test(code)) return "needs keyboard input";
  if (/\bopen\s*\(/.test(code)) return "reads or writes files";
  if (/\b(requests|urllib|socket|http\.client)\b|\bfrom js import|\bimport js\b/.test(code)) return "needs the internet";
  if (/^\s*(>>>|\$ )/m.test(code)) return "looks like a console session, not a program";

  return null;
}

/** "ModuleNotFoundError: No module named 'numpy'" → "numpy"; null for other errors. */
export function missingModule(error: string): string | null
{
  return error.match(/ModuleNotFoundError: No module named '([\w.]+)'/)?.[1] ?? null;
}

/**
 * The useful end of a Python traceback: from the first line in the user's code ("<exec>") on,
 * without Pyodide's own frames, and at most `max` lines.
 */
export function errorTail(traceback: string, max = 4): string
{
  const lines = traceback.trimEnd().split("\n");
  const start = lines.findIndex((l) => l.includes('File "<exec>"'));
  const kept = (start >= 0 ? lines.slice(start) : lines).filter((l) => !l.includes('File "/lib/python'));

  return kept.slice(-max).join("\n");
}

/** Shortens very long output, saying where it was cut. */
export function capOutput(output: string): string
{
  return output.length > MAX_OUTPUT_CHARS ? `${output.slice(0, MAX_OUTPUT_CHARS)}\n… (output cut at ${MAX_OUTPUT_CHARS.toLocaleString()} characters)` : output;
}

/** True if a run should trigger one fix attempt: a crash (not a skip, a missing package, or a slow loop). */
export function needsFix(runs: readonly CodeRun[]): boolean
{
  return runs.some((r) => r.status === "error");
}

/** The message sent back to the model when its code crashes. */
export function codeFixPrompt(runs: readonly CodeRun[], blocks: readonly CodeBlockRef[]): string
{
  const failures = runs
    .filter((r) => r.status === "error")
    .map((r) =>
    {
      const code = blocks.find((b) => b.block === r.block)?.code ?? "";

      return `This code:\n\`\`\`python\n${code}\n\`\`\`\nstopped with this error:\n\`\`\`\n${r.error ?? ""}\n\`\`\``;
    });

  return [
    "The Python code in your answer was run, and it crashed.",
    "",
    ...failures,
    "",
    "Rewrite your whole answer with working code. Keep the explanation, and correct it if it described the broken code.",
  ].join("\n");
}

/** One line for the facts table: "ran ✓ (2 blocks)", "crashed, fixed after 1 try", … */
export function describeRuns(runs: readonly CodeRun[], fixed: boolean | undefined): string
{
  const ran = runs.filter((r) => r.status === "ok").length;
  const failed = runs.some((r) => r.status === "error");
  const blocks = (n: number) => `${n} block${n === 1 ? "" : "s"}`;

  if (fixed === true) return `crashed, fixed after 1 try (${blocks(ran)} ran)`;
  if (failed) return fixed === false ? "crashed; the fix didn't help" : "crashed";
  if (ran > 0) return `ran ✓ (${blocks(ran)})`;
  if (runs.some((r) => r.status === "timeout")) return "stopped after 5 s";

  return "not run";
}

// ---------- Math ----------

/** A calculation found in an answer, with the result it states and the calculator's result. */
export interface Calculation
{
  /** As written in the answer, e.g. "17 × 23 = 381". */
  text: string;
  expression: string;
  stated: number;
  actual: number;
  ok: boolean;
}

// ---------- Safe expression evaluator ----------

type Token = { kind: "num"; value: number } | { kind: "op"; value: string } | { kind: "fn"; value: string } | { kind: "paren"; value: "(" | ")" };

const FUNCTIONS: Record<string, (x: number) => number> = { sqrt: Math.sqrt, abs: Math.abs, ln: Math.log, log: Math.log10 };

/** Turns "×", "÷", "−", "**" and "1,000" into plain ASCII forms. */
export function normalize(expression: string): string
{
  return expression
    .replace(/[×xX·∙]/g, (m, i, s) => (m === "x" || m === "X" ? (/\d\s*$/.test(s.slice(0, i)) ? "*" : m) : "*"))
    .replace(/÷/g, "/")
    .replace(/[−–]/g, "-")
    .replace(/\*\*/g, "^")
    .replace(/√\s*(\d+(?:\.\d+)?)/g, "sqrt($1)")
    .replace(/(\d),(?=\d{3}\b)/g, "$1");
}

function tokenize(expression: string): Token[] | null
{
  const tokens: Token[] = [];
  const re = /\s*(?:(\d+(?:\.\d+)?|\.\d+)|([a-z]+)|([-+*/^%()]))/gy;
  let match: RegExpExecArray | null;
  let consumed = 0;

  while ((match = re.exec(expression)) !== null)
  {
    consumed = re.lastIndex;

    if (match[1] !== undefined) tokens.push({ kind: "num", value: Number(match[1]) });
    else if (match[2] !== undefined)
    {
      if (!(match[2] in FUNCTIONS)) return null;
      tokens.push({ kind: "fn", value: match[2] });
    }
    else if (match[3] === "(" || match[3] === ")") tokens.push({ kind: "paren", value: match[3] });
    else tokens.push({ kind: "op", value: match[3] });
  }

  return consumed === expression.trimEnd().length && tokens.length > 0 ? tokens : null;
}

/** Evaluates an arithmetic expression; null if it isn't one. Recursive descent, so precedence is right. */
export function evaluate(expression: string): number | null
{
  const tokens = tokenize(normalize(expression).trim());

  if (!tokens) return null;

  let pos = 0;
  const peek = () => tokens[pos];
  const isOp = (value: string) => peek()?.kind === "op" && peek()!.value === value;

  // expression := term (("+" | "-") term)*
  const parseExpression = (): number =>
  {
    let value = parseTerm();

    while (isOp("+") || isOp("-")) value = tokens[pos++].value === "+" ? value + parseTerm() : value - parseTerm();

    return value;
  };

  // term := power (("*" | "/") power)*
  const parseTerm = (): number =>
  {
    let value = parsePower();

    while (isOp("*") || isOp("/")) value = tokens[pos++].value === "*" ? value * parsePower() : value / parsePower();

    return value;
  };

  // power := unary ("^" power)?   (right-associative)
  const parsePower = (): number =>
  {
    const base = parseUnary();

    if (isOp("^"))
    {
      pos++;

      return base ** parsePower();
    }

    return base;
  };

  // unary := "-" unary | primary "%"?
  const parseUnary = (): number =>
  {
    if (isOp("-"))
    {
      pos++;

      return -parseUnary();
    }

    if (isOp("+"))
    {
      pos++;

      return parseUnary();
    }

    let value = parsePrimary();

    if (isOp("%"))
    {
      pos++;
      value /= 100;
    }

    return value;
  };

  const parsePrimary = (): number =>
  {
    const token = tokens[pos++];

    if (!token) throw new Error("end");
    if (token.kind === "num") return token.value;

    if (token.kind === "fn")
    {
      if (peek()?.kind !== "paren" || peek()!.value !== "(") throw new Error("fn");

      return FUNCTIONS[token.value](parsePrimary());
    }

    if (token.kind === "paren" && token.value === "(")
    {
      const value = parseExpression();

      if (tokens[pos++]?.value !== ")") throw new Error("paren");

      return value;
    }

    throw new Error("unexpected");
  };

  try
  {
    const value = parseExpression();

    return pos === tokens.length && Number.isFinite(value) ? value : null;
  }
  catch
  {
    return null;
  }
}

// ---------- Finding calculations in an answer ----------

/**
 * "17 × 23 = 381", "(4 + 6) / 2 = 5", "15% × 80 = 12", "2^10 = 1,024". The left side needs at least one
 * operator, so plain statements like "x = 5" or "Step 1 = start" are ignored.
 */
const EQUATION = /((?:[(√]\s*)*-?\d[\d,.]*(?:\s*%)?(?:\s*\)*\s*(?:[-+×xX*·÷/^−–]|\*\*)\s*[(√]*\s*-?\d[\d,.]*(?:\s*%)?\s*\)*)+)\s*=\s*(-?\d[\d,]*(?:\.\d+)?)(?![\d.,]*\d)/g;

/** Every calculation written in the prose of an answer (code blocks and inline code are skipped). */
export function findCalculations(answer: string): Calculation[]
{
  const prose = answer.replace(/```[\s\S]*?(```|$)/g, " ").replace(/`[^`\n]*`/g, " ");
  const found: Calculation[] = [];

  for (const match of prose.matchAll(EQUATION))
  {
    const expression = match[1].trim();
    const actual = evaluate(expression);
    const stated = Number(match[2].replace(/,/g, ""));

    if (actual === null || !Number.isFinite(stated)) continue;

    found.push({ text: `${expression} = ${match[2]}`, expression, stated, actual, ok: matches(stated, actual, match[2]) });
  }

  return found;
}

/**
 * A stated result matches if it equals the exact value rounded to the decimals it was written with
 * (so "22 / 7 = 3.14" is fine), with a tiny tolerance for floating point.
 */
export function matches(stated: number, actual: number, written: string): boolean
{
  const decimals = written.includes(".") ? written.split(".")[1].length : 0;
  const rounded = Number(actual.toFixed(decimals));
  const tolerance = Math.max(1e-9, Math.abs(actual) * 1e-9);

  return Math.abs(stated - rounded) <= tolerance || Math.abs(stated - actual) <= 0.5 * 10 ** -decimals + tolerance;
}

/** How a result is shown: no long float tails ("0.1 + 0.2" → "0.3"). */
export function formatNumber(value: number): string
{
  return Number.isInteger(value) ? value.toLocaleString("en-US") : String(Number(value.toPrecision(12)));
}

/** The message sent back to the model when its arithmetic is wrong. */
export function mathFixPrompt(wrong: readonly Calculation[]): string
{
  const lines = wrong.map((c) => `- ${c.expression} = ${formatNumber(c.actual)} (your answer says ${formatNumber(c.stated)})`);

  return [
    "A calculator checked the arithmetic in your answer and found mistakes:",
    ...lines,
    "",
    "Rewrite your whole answer with the corrected numbers, including any later steps that used them. Keep everything else the same.",
  ].join("\n");
}

// ---------- The scripted check ----------

/**
 * Why code wasn't run when the Python runner itself failed (it didn't load, or the worker died).
 * Shown as "Not run: …", so a broken setup is never reported as the user's code crashing.
 */
export function notRunReason(error: unknown): string
{
  const message = (error instanceof Error ? error.message : String(error)).replace(/^Python couldn't load: /, "");

  return `Python didn't load (${message})`;
}

/** Which checks to run (Settings → Checking answers). */
export interface CheckOptions
{
  runPython: boolean;
  checkMath: boolean;
  /** The question included pasted text: don't run its answer's code automatically (see `hasPastedText`). */
  pasted?: boolean;
}

/** Shown instead of running code automatically when the question included pasted text. */
export const PASTED_NOT_RUN = "your question included pasted text, so code isn't run automatically. Press ▶ Run if you trust it";

/** What the check needs from the app; injected so tests can use fakes. */
export interface CheckTools
{
  /** Runs Python blocks (in the worker) and returns one result per block. */
  run: (blocks: CodeBlockRef[]) => Promise<CodeRun[]>;
  /** One model fix: the model sees its answer and the evidence, and returns a rewritten answer (or null). */
  fix: (answer: string, evidence: string) => Promise<string | null>;
  /** Progress text under the reply ("Running the code…"); "" clears it. */
  note: (text: string) => void;
  /** True once the user pressed Stop. */
  stopped: () => boolean;
}

/** An answer after the tool checks: its final text and what the checks found. */
export interface CheckedAnswer
{
  text: string;
  codeRuns?: CodeRun[];
  codeFixed?: boolean;
  math?: MathCheck;
  firstAttempt?: string;
  firstAttemptReason?: string;
}

/**
 * A scripted check after each answer (the code decides each step, not the model):
 * 1. run the answer's Python; if it crashes, give the model the error and take its fixed answer;
 * 2. recompute calculations written in the answer; if one is wrong, give the model the right
 *    numbers and take its corrected answer.
 * Each fix happens at most once, and the first attempt is kept so the change is visible.
 */
export async function checkAnswer(answer: string, options: CheckOptions, tools: CheckTools): Promise<CheckedAnswer>
{
  const checked: CheckedAnswer = { text: answer };

  if (!answer || tools.stopped()) return checked;

  // Pasted text can tell the model to write harmful code; let the user decide to run it.
  if (options.runPython && options.pasted)
  {
    const blocks = pythonBlocks(answer);

    if (blocks.length) checked.codeRuns = blocks.map((b) => ({ block: b.block, status: "skipped" as const, output: "", note: PASTED_NOT_RUN }));
  }
  else if (options.runPython && pythonBlocks(answer).length > 0) await checkPython(checked, tools);
  if (options.checkMath && !tools.stopped()) await checkMath(checked, tools);

  tools.note("");

  return checked;
}

/** Step 1: run the code; on a crash, one fix and a second run. A runner failure leaves the answer as it is. */
async function checkPython(checked: CheckedAnswer, tools: CheckTools): Promise<void>
{
  try
  {
    tools.note("Running the code…");
    checked.codeRuns = await tools.run(pythonBlocks(checked.text));

    if (!needsFix(checked.codeRuns) || tools.stopped()) return;

    tools.note("The code crashed; asking the model to fix it…");

    const fixed = await tools.fix(checked.text, codeFixPrompt(checked.codeRuns, pythonBlocks(checked.text)));

    if (!fixed) return;

    const crash = checked.codeRuns.find((r) => r.status === "error")?.error?.split("\n").at(-1) ?? "";

    checked.firstAttempt = checked.text;
    checked.firstAttemptReason = `Its code crashed: ${crash}`;
    checked.text = fixed;

    tools.note("Running the fixed code…");
    checked.codeRuns = await tools.run(pythonBlocks(fixed));
    checked.codeFixed = !needsFix(checked.codeRuns);
  }
  catch (e)
  {
    console.warn("Python check failed", e);

    // Python itself failed (e.g. it didn't load): say so under each block, never "crashed".
    checked.codeRuns = pythonBlocks(checked.text).map((b) => ({ block: b.block, status: "skipped" as const, output: "", note: notRunReason(e) }));
  }
}

/** Step 2: recompute the calculations; if one is wrong, one fix, then check the fixed answer. */
async function checkMath(checked: CheckedAnswer, tools: CheckTools): Promise<void>
{
  const calculations = findCalculations(checked.text);
  const wrong = calculations.filter((c) => !c.ok);

  if (calculations.length === 0) return;

  const math: MathCheck = { checked: calculations.length, wrong: wrong.map(({ expression, stated, actual }) => ({ expression, stated, actual })) };

  checked.math = math;

  if (wrong.length === 0) return;

  tools.note("A calculation is wrong; asking the model to correct it…");

  const fixed = await tools.fix(checked.text, mathFixPrompt(wrong));

  if (!fixed)
  {
    math.fixed = false;

    return;
  }

  // If the code fix already replaced the answer, its first attempt is the one to keep.
  if (!checked.firstAttempt)
  {
    checked.firstAttempt = checked.text;
    checked.firstAttemptReason = `A calculator found wrong arithmetic: ${wrong.map((c) => c.text).join("; ")}`;
  }

  checked.text = fixed;
  math.fixed = findCalculations(fixed).every((c) => c.ok);
}
