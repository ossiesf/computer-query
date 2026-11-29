/**
 * Renders the chat log.
 *
 * @module
 */
import { formatNumber, type CodeRun, type ErrorReport } from "../checks";
import { wordCount } from "../markdown";
import { replyFacts, type Fact } from "../replyFacts";
import { attachmentChip, copyButton, el } from "./widgets";
import { shortName } from "../models";
import { renderRichText } from "./richText";
import type { ChatEntry, CodeEdits, ReplyMeta, TokenInfo } from "../types";

/** How close to the bottom (px) still counts as "following" the newest text. */
const FOLLOW_THRESHOLD_PX = 80;

const STYLE_TAG_HELP =
  "Style check: each answer is checked for first-person words, feelings, greetings, and flattery (code is ignored). " +
  "If it fails, the model rewrites it, up to 2 tries; if no rewrite passes, the original answer is kept. Settings → Style enforcement.";

/** Display settings the chat reads on each draw. */
export interface DisplayOptions
{
  showReasoning: boolean;
  showLogprobs: boolean;
  showStats: boolean;
  showRequest: boolean;
}

/** A reply that is still streaming in. */
export interface PendingReply
{
  /** Shows the answer so far (markdown); empty text shows the waiting dots. */
  setText(text: string): void;
  /** Streams the model's reasoning into its own area above the answer; it collapses when `done`. */
  setReasoning(text: string, done: boolean): void;
  /** A small status line under the reply, e.g. "Checking style…". */
  setNote(text: string): void;
  /** True once Stop was pressed. */
  readonly stopped: boolean;
  /** Removes the in-progress reply (the finished one replaces it). */
  remove(): void;
}

/** Editing an answer's code, and running its Python again from its ▶ Run button. */
export interface CodeRunOptions
{
  /** True when running code is turned on in Settings. */
  enabled: () => boolean;
  /** Runs Python block `block` of `answer` (with the blocks before it, with your edits) and returns its result. */
  run: (answer: string, block: number, edits: CodeEdits | undefined) => Promise<CodeRun | undefined>;
  /** Called after an edit is saved or reset, to save the chat. */
  edited: () => void;
  /** "Ask about this error": sends the question, with the code and error attached. */
  ask: (report: ErrorReport) => void;
}

/** How unanswered questions offer to be asked again. */
export interface RetryOptions
{
  /** True when asking again would work (a model is loaded). */
  canRetry: () => boolean;
  /** Asks an unanswered question again. */
  onRetry: (entry: Extract<ChatEntry, { role: "user" }>) => void;
}

type AssistantEntry = Extract<ChatEntry, { role: "assistant" }>;

/** Dev mode: ✓/✗ buttons to label whether an answer is in style. */
export interface LabelOptions
{
  /** Dev mode: saves your ✓/✗ label for an answer. */
  onLabel: (entry: AssistantEntry, label: "good" | "bad") => void;
}

/**
 * The chat history: draws questions, answers (markdown, reasoning, checks, facts) and notes,
 * and the reply being written.
 */
export class ChatView
{
  constructor(
    private readonly log: HTMLElement,
    /** Current display settings (show reasoning, stats, …), read on each draw. */
    private readonly display: () => DisplayOptions,
    private readonly retry: RetryOptions,
    private readonly labels: LabelOptions | null = null,
    private readonly code: CodeRunOptions | null = null,
  )
  {
    // Follow new text only while the reader is at the bottom; scrolling up to read stops that.
    log.addEventListener("scroll", () =>
    {
      this.following = log.scrollHeight - log.scrollTop - log.clientHeight < FOLLOW_THRESHOLD_PX;
    }, { passive: true });
  }

  /** True while the chat is scrolled to (near) the bottom. */
  private following = true;

  /** Redraws the whole chat. */
  render(entries: readonly ChatEntry[]): void
  {
    this.log.textContent = "";
    entries.forEach((entry) => this.append(entry));
  }

  /** Adds an entry and returns its element. */
  append(entry: ChatEntry): HTMLElement
  {
    const message = el("div", { className: `msg ${entry.role}` });

    if (entry.role === "note" && entry.danger) message.classList.add("danger");

    const body = el("div", { className: "body", text: entry.content });

    if (entry.role === "assistant")
    {
      // Markdown, with editable code, and Python output panels and ▶ Run buttons when running code is on.
      const canRun = this.code?.enabled() ?? false;

      renderRichText(body, entry.content, {
        codeRuns: entry.meta?.codeRuns,
        onRun: canRun ? (block) => this.runBlock(entry, block) : undefined,
        edits: entry.codeEdits,
        editRuns: entry.editRuns,
        onEdit: this.code ? (block, code) => this.saveEdit(entry, block, code) : undefined,
        onAsk: this.code ? (report) => this.code!.ask(report) : undefined,
      });
    }

    message.append(body);

    // A question's pasted attachments, as chips that open to show the text.
    if (entry.role === "user" && entry.attachments?.length)
    {
      const chips = el("div", { className: "attachments" });

      entry.attachments.forEach((a) => chips.append(attachmentChip(a)));
      message.append(chips);
      if (!entry.content) body.remove(); // pasted text only, nothing typed
    }

    if (entry.role === "assistant" && entry.meta) this.addReplyDetails(message, body, entry.meta, entry.content);

    if (entry.role === "assistant" && entry.meta?.styleRunId !== undefined && this.labels)
    {
      message.append(this.labelButtons(entry));
    }

    if (entry.role === "user" && entry.unanswered && this.retry.canRetry())
    {
      const button = el("button", { className: "small ask-again", text: "↻ Ask again" });

      button.type = "button";
      button.addEventListener("click", () => this.retry.onRetry(entry));
      message.append(button);
    }

    this.log.append(message);
    this.scrollToEnd(true);

    return message;
  }

  /**
   * Shows a placeholder reply that can be updated as text streams in. Until the first text
   * arrives it shows animated dots, so a pause before the answer doesn't look like nothing happened.
   */
  pending(onStop: () => void): PendingReply
  {
    const message = this.append({ role: "assistant", content: "" });
    const body = message.querySelector<HTMLElement>(".body")!;
    const showWaiting = () => body.replaceChildren(waitingDots());

    // Under the reply: a Stop button, then a status note ("Checking style…").
    const stop = el("button", { className: "small stop-btn", text: "Stop" });
    const note = el("span");
    let stopped = false;

    stop.type = "button";
    stop.setAttribute("aria-label", "Stop this reply");
    stop.addEventListener("click", () =>
    {
      stopped = true;
      stop.disabled = true;
      stop.textContent = "Stopping…";
      onStop();
    });

    // Show the waiting dots, with the Stop line under them.
    const metaLine = el("div", { className: "meta pending-meta" });

    metaLine.append(stop, note);
    message.append(metaLine);
    showWaiting();

    // The reasoning area appears above the answer once the model starts thinking.
    let reasoning: ReturnType<typeof reasoningSection> | null = null;

    // Streamed text arrives many times a second; draw only the latest, once per screen frame,
    // so long answers don't re-render their markdown for every token.
    let latestText: string | null = null;
    let latestReasoning: { text: string; done: boolean } | null = null;
    let frame = 0;

    const render = () =>
    {
      frame = 0;

      if (latestReasoning && latestReasoning.text.trim())
      {
        if (!reasoning)
        {
          reasoning = reasoningSection(true);
          message.insertBefore(reasoning.details, body);
        }

        reasoning.update(latestReasoning.text, latestReasoning.done);
      }

      if (latestText !== null)
      {
        if (latestText.trim() === "") showWaiting();
        else renderRichText(body, latestText);
      }

      latestText = null;
      latestReasoning = null;
      this.scrollToEnd();
    };

    const scheduleRender = () =>
    {
      frame ||= requestAnimationFrame(render);
    };

    return {
      get stopped()
      {
        return stopped;
      },
      setReasoning: (text, done) =>
      {
        if (!text.trim()) return;

        latestReasoning = { text, done };
        scheduleRender();
      },
      setText: (text) =>
      {
        latestText = text;
        scheduleRender();
      },
      setNote: (text) =>
      {
        note.textContent = text;
        this.scrollToEnd();
      },
      remove: () =>
      {
        cancelAnimationFrame(frame);
        message.remove();
      },
    };
  }

  /** A note shown temporarily (not saved to history). Returns a function that removes it. */
  transientNote(text: string): () => void
  {
    const message = this.append({ role: "note", content: text });

    return () => message.remove();
  }

  /** Adds everything under an answer: reasoning, token shading, math check, first attempt, facts table, copy. */
  private addReplyDetails(message: HTMLElement, body: HTMLElement, meta: ReplyMeta, content: string): void
  {
    const { showReasoning, showLogprobs, showStats, showRequest } = this.display();

    if (meta.reasoning && showReasoning)
    {
      const section = reasoningSection(false);

      section.update(meta.reasoning, true);
      message.insertBefore(section.details, body);
    }

    if (meta.tokens && showLogprobs)
    {
      const alternatives = el("div", { className: "alts" });

      renderTokens(body, meta.tokens, alternatives);
      message.append(alternatives);
    }

    // What the checks found: a math line, and the first attempt if a fix replaced it. Never silent.
    const checkLine = mathLine(meta);

    if (checkLine) message.append(checkLine);

    if (meta.firstAttempt)
    {
      const first = el("details", { className: "first-attempt" });
      const firstBody = el("div", { className: "first-attempt-body" });

      if (meta.firstAttemptReason) firstBody.append(el("p", { className: "first-attempt-reason", text: meta.firstAttemptReason }));
      firstBody.append(el("div"));
      renderRichText(firstBody.lastElementChild as HTMLElement, meta.firstAttempt);
      first.append(el("summary", { text: "Show first attempt (before the fix)" }), firstBody);
      message.append(first);
    }

    // Under the reply: a collapsible table of facts (two label/value pairs per row), and the copy button.
    const facts = el("dl", { className: "facts" });
    const list = replyFacts(meta, { showStats, modelName: meta.model ? shortName(meta.model) : undefined });

    for (const fact of list)
    {
      const value = el("dd", { className: fact.tone ?? "", text: fact.value });

      if (fact.isStyle) value.title = meta.styleLog?.length ? `${STYLE_TAG_HELP}\n\nThis answer:\n${meta.styleLog.join("\n")}` : STYLE_TAG_HELP;

      const row = el("div", { className: "fact" });

      row.dataset.fact = fact.label;
      row.append(el("dt", { text: fact.label }), value);
      facts.append(row);
    }

    // Collapsed, it shows a one-line summary: the model, plus anything that needs attention.
    const panel = el("details", { className: "facts-panel" });

    panel.append(el("summary", { text: factsSummary(list) }), facts);

    const metaLine = el("div", { className: "meta reply-meta" });

    metaLine.append(list.length ? panel : el("span"), copyButton(() => content, "Copy answer"));
    message.append(metaLine);

    if (meta.request && showRequest)
    {
      const details = el("details");

      details.append(el("summary", { text: "Exact request sent" }), el("pre", { text: meta.request }));
      message.append(details);
    }
  }

  /** Saves (or, with `null`, removes) your edit of one code block, then saves the chat. A changed edit drops its old output. */
  private saveEdit(entry: AssistantEntry, block: number, code: string | null): void
  {
    const edits = { ...entry.codeEdits };

    if (edits[block] !== (code ?? undefined)) this.setEditRun(entry, block, null);

    if (code === null) delete edits[block];
    else edits[block] = code;

    if (Object.keys(edits).length) entry.codeEdits = edits;
    else delete entry.codeEdits;

    this.code?.edited();
  }

  /** Runs a block (as edited); an edited block's output is saved with the chat. */
  private async runBlock(entry: AssistantEntry, block: number): Promise<CodeRun | undefined>
  {
    const run = await this.code!.run(entry.content, block, entry.codeEdits);

    if (run && entry.codeEdits?.[block] !== undefined)
    {
      this.setEditRun(entry, block, run);
      this.code!.edited();
    }

    return run;
  }

  /** Sets (or, with `null`, clears) the saved output of an edited block. */
  private setEditRun(entry: AssistantEntry, block: number, run: CodeRun | null): void
  {
    const runs = { ...entry.editRuns };

    if (run) runs[block] = run;
    else delete runs[block];

    if (Object.keys(runs).length) entry.editRuns = runs;
    else delete entry.editRuns;
  }

  /** "In style? ✓ ✗" — clicking the selected one again clears the label. */
  private labelButtons(entry: AssistantEntry): HTMLElement
  {
    const row = el("div", { className: "label-row", text: "In style? " });

    for (const [label, text] of [["good", "✓"], ["bad", "✗"]] as const)
    {
      const button = el("button", { className: "small label-btn", text });

      button.type = "button";
      button.setAttribute("aria-label", label === "good" ? "In style" : "Not in style");
      button.setAttribute("aria-pressed", String(entry.meta?.styleLabel === label));
      button.addEventListener("click", () => this.labels?.onLabel(entry, label));
      row.append(button);
    }

    return row;
  }

  /** Scrolls to the newest message: always for a new message, otherwise only if the reader is following. */
  private scrollToEnd(force = false): void
  {
    if (!force && !this.following) return;

    this.following = true;
    this.log.scrollTop = this.log.scrollHeight;
  }
}

/** "✓ Math checked: 3 calculations match a calculator." or "⚠ Corrected: 17 × 23 is 391, not 381 (calculator)." */
function mathLine(meta: ReplyMeta): HTMLElement | null
{
  const math = meta.math;

  if (!math || math.checked === 0) return null;

  const line = el("div", { className: "check-line" });
  const wrong = math.wrong.map((w) => `${w.expression} is ${formatNumber(w.actual)}, not ${formatNumber(w.stated)}`).join("; ");

  line.title = "Small AI models often get exact arithmetic wrong, so calculations in answers are recomputed with a calculator. Turn this off in Settings → Checking answers.";

  if (math.wrong.length === 0)
  {
    line.textContent = `✓ Math checked: ${math.checked === 1 ? "1 calculation matches" : `${math.checked} calculations match`} a calculator.`;
    line.classList.add("ok");
  }
  else
  {
    line.textContent = math.fixed ? `⚠ Corrected: ${wrong} (calculator).` : `⚠ The calculator disagrees: ${wrong}. The fix didn't help; check these numbers.`;
    line.classList.add("warn");
  }

  return line;
}

/** One line for the collapsed facts: "Qwen3-1.7B · Think on · 24.5 tokens/s", plus a stop or style result. */
function factsSummary(facts: Fact[]): string
{
  const pick = (label: string) => facts.find((f) => f.label === label);
  const parts = [
    pick("Model")?.value,
    pick("Think") ? "Think on" : undefined,
    pick("Speed")?.value,
    pick("Style") ? `style ${pick("Style")!.value}` : undefined,
    pick("Stopped") ? "stopped" : undefined,
    pick("Repeat") ? "asked again" : undefined,
    pick("Code")?.value.includes("fixed") ? "code fixed" : pick("Code")?.value.startsWith("crashed") ? "code crashed" : undefined,
    pick("Math")?.value.includes("corrected") ? "math corrected" : pick("Math")?.value.includes("wrong") ? "math may be wrong" : undefined,
  ];

  return parts.filter(Boolean).join(" · ") || "Details";
}

/**
 * The model's reasoning, in its own muted area above the answer, with markdown like the answer.
 * While it streams it is open and follows the newest text; once the answer starts it collapses.
 */
function reasoningSection(live: boolean): { details: HTMLDetailsElement; update: (text: string, done: boolean) => void }
{
  const details = el("details", { className: "reasoning" });
  const summary = el("summary");
  const content = el("div", { className: "reasoning-body" });
  let finished = false;

  details.open = live;
  details.append(summary, content);

  const update = (text: string, done: boolean) =>
  {
    renderRichText(content, text);

    // Keep the newest reasoning in view while it's being written.
    if (!done) content.scrollTop = content.scrollHeight;

    if (done && !finished)
    {
      finished = true;
      details.open = false;
    }

    summary.textContent = done ? `Reasoning (${wordCount(text)} words)` : `Thinking… (${wordCount(text)} words)`;
    details.classList.toggle("live", !done);
  };

  return { details, update };
}

/** Three dots that fill in one by one (". .. ..."), shown while waiting for the first text. */
function waitingDots(): HTMLElement
{
  const dots = el("span", { className: "waiting" });

  dots.setAttribute("role", "status");
  dots.setAttribute("aria-label", "Waiting for the answer");
  dots.append(el("span", { text: "." }), el("span", { text: "." }), el("span", { text: "." }));

  return dots;
}

/** Shades each token by the model's uncertainty; clicking shows the alternatives it considered. */
function renderTokens(body: HTMLElement, tokens: TokenInfo[], alternativesLine: HTMLElement): void
{
  body.textContent = "";

  for (const [token, logprob, alternatives] of tokens)
  {
    const probability = Math.exp(logprob);
    const options = alternatives
      .map(([text, lp]) => `${JSON.stringify(text)} ${(Math.exp(lp) * 100).toFixed(1)}%`)
      .join("  ·  ");

    const span = el("span", { className: "tok", text: token });

    span.style.background = `rgba(232, 106, 95, ${((1 - probability) * 0.65).toFixed(3)})`;
    span.title = options;
    span.addEventListener("click", () =>
    {
      alternativesLine.textContent = `Chosen ${JSON.stringify(token)} ${(probability * 100).toFixed(1)}%  —  candidates: ${options}`;
    });
    body.append(span);
  }
}
