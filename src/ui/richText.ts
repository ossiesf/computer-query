/**
 * Renders an answer's markdown as DOM nodes: headings, paragraphs, lists, quotes, tables,
 * rules, code blocks with copy buttons, and inline bold/italic/code/links.
 * Text is only ever set with textContent, so model output can never inject HTML.
 *
 * @module
 */
import { errorReport, notRunReason, PYTHON_LANGS, type CodeRun, type ErrorReport } from "../checks";
import type { CodeEdits, EditRuns } from "../types";
import { parseMarkdown, type Block, type Inline } from "../markdown";
import type { CodeEditor } from "./codeEditor";
import { copyButton, el } from "./widgets";

/** Extras for rendering an answer: code-run results, the ▶ Run handler, and your edits. */
export interface RichTextOptions
{
  /** Results of running the answer's Python, shown under each code block (by block number). */
  codeRuns?: readonly CodeRun[];
  /** Runs Python block `block` again (with the blocks before it, and your edits); adds a ▶ Run button when given. */
  onRun?: (block: number) => Promise<CodeRun | undefined>;
  /** Your edited code, by block number (see `CodeEdits`). */
  edits?: CodeEdits;
  /** The last run of each edited block, shown under it (see `EditRuns`). */
  editRuns?: EditRuns;
  /** Saves an edit (`code`) or removes it (`null`, back to the model's code); adds Edit buttons when given. */
  onEdit?: (block: number, code: string | null) => void;
  /** "Ask about this error": sends the model a question with the code and error; adds the button to crashes and timeouts. */
  onAsk?: (report: ErrorReport) => void;
}

/** Code blocks are numbered in reading order while rendering, to match checks.codeBlocks. */
interface RenderContext
{
  nextBlock: number;
  options: RichTextOptions;
}

/** Renders an answer's markdown into `container` with DOM nodes (never HTML from the model). */
export function renderRichText(container: HTMLElement, text: string, options: RichTextOptions = {}): void
{
  const context: RenderContext = { nextBlock: 0, options };

  container.textContent = "";
  container.classList.add("md");
  parseMarkdown(text).forEach((block) => container.append(renderBlock(block, context)));
}

// ---------- Blocks ----------

function renderBlock(block: Block, context: RenderContext): HTMLElement
{
  switch (block.kind)
  {
    case "paragraph":
      return withInline(el("p", { className: "prose" }), block.inline);

    case "heading":
      // Answers sit inside a chat bubble, so headings are scaled down: h1–h2 → h3, h3–h6 → h4.
      return withInline(el(block.level <= 2 ? "h3" : "h4", { className: "md-heading" }), block.inline);

    case "code":
      return renderCode(block, context.nextBlock++, context.options);

    case "list":
    {
      const list = el(block.ordered ? "ol" : "ul");

      if (block.ordered && block.start !== 1) list.setAttribute("start", String(block.start));

      for (const item of block.items)
      {
        const li = el("li");

        item.forEach((child) => li.append(renderBlock(child, context)));
        list.append(li);
      }

      return list;
    }

    case "quote":
    {
      const quote = el("blockquote");

      block.blocks.forEach((child) => quote.append(renderBlock(child, context)));

      return quote;
    }

    case "table":
      return renderTable(block.header, block.rows);

    case "rule":
      return el("hr");
  }
}

/**
 * A code block: header (language, "edited", Edit/Reset, ▶ Run, copy), the code, and its output.
 * Edit swaps the code for an editor (loaded on first use); Done or Escape saves it.
 */
function renderCode(block: Extract<Block, { kind: "code" }>, index: number, options: RichTextOptions): HTMLElement
{
  const head = el("div", { className: "code-head" });
  const label = el("span", { className: "code-lang", text: block.lang || "code" });
  const edited = el("span", { className: "code-edited", text: "edited" });
  const tools = el("span", { className: "code-tools" });
  const isPython = PYTHON_LANGS.has(block.lang.toLowerCase());
  const wrapper = el("div", { className: "code-block" });
  const body = el("div", { className: "code-body" });
  let current = options.edits?.[index] ?? block.code;
  let editor: CodeEditor | null = null;
  let panel: HTMLElement | null = null;
  let runButton: HTMLButtonElement | null = null;

  head.append(el("span", { className: "code-label" }), tools);
  head.firstElementChild!.append(label, edited);
  wrapper.append(head, body);

  // The code itself, as plain text (or the editor while editing).
  const showCode = (): void =>
  {
    const code = el("code", { text: current });
    const pre = el("pre");

    if (block.lang) code.dataset.lang = block.lang;

    pre.append(code);
    body.replaceChildren(pre);
    edited.hidden = current === block.code;
    wrapper.classList.toggle("edited", current !== block.code);
  };

  showCode();

  // "Ask about this error" sends the code as it was run (your edit included).
  const askFor = (r: CodeRun): (() => void) | undefined =>
    options.onAsk ? () => options.onAsk!(errorReport(current, block.lang, r)) : undefined;

  // Output of running it, under the code: the model's code's run, or your edit's last run.
  const run = current === block.code ? options.codeRuns?.find((r) => r.block === index) : options.editRuns?.[index];

  panel = run ? outputPanel(run, askFor(run)) : null;

  if (panel) wrapper.append(panel);

  if (!block.complete) return wrapper;

  // Edit / Done and Reset.
  const editButton = el("button", { className: "small edit-btn", text: "Edit" });
  const resetButton = el("button", { className: "small reset-btn", text: "Reset" });

  editButton.type = "button";
  resetButton.type = "button";
  resetButton.title = "Go back to the model's code";

  // Saves what's in the editor and shows it as code again.
  const finishEditing = (): void =>
  {
    if (!editor) return;

    current = editor.text();
    editor.destroy();
    editor = null;
    options.onEdit?.(index, current === block.code ? null : current);
    showCode();
    editButton.textContent = "Edit";
    resetButton.hidden = current === block.code;
  };

  const startEditing = async (): Promise<void> =>
  {
    editButton.disabled = true;

    const { createCodeEditor } = await import("./codeEditor");
    const host = el("div", { className: "code-editor" });

    body.replaceChildren(host);
    editor = createCodeEditor(host, current, {
      lang: block.lang,
      onRun: isPython && options.onRun ? () => runButton?.click() : undefined,
      onDone: finishEditing,
    });
    editor.focus();
    editButton.textContent = "Done";
    editButton.disabled = false;
  };

  editButton.addEventListener("click", () => void (editor ? finishEditing() : startEditing()));
  resetButton.addEventListener("click", () =>
  {
    editor?.destroy();
    editor = null;
    current = block.code;
    options.onEdit?.(index, null);
    showCode();
    editButton.textContent = "Edit";
    resetButton.hidden = true;
  });
  resetButton.hidden = current === block.code;

  if (options.onEdit) tools.append(resetButton, editButton);

  // ▶ Run for Python: saves any edit in progress, then runs.
  if (isPython && options.onRun)
  {
    const button = el("button", { className: "small run-btn", text: "▶ Run" });

    runButton = button;
    button.type = "button";
    button.title = "Run this code in your browser (no internet, stopped after 5 s). Ctrl/Cmd+Enter while editing";
    button.addEventListener("click", async () =>
    {
      finishEditing();
      button.disabled = true;
      button.textContent = "Running…";

      // A failure here is Python itself not loading, not the code crashing.
      const result = await options.onRun!(index).catch((e: unknown): CodeRun => ({
        block: index, status: "skipped", output: "", note: notRunReason(e),
      }));
      const next = result ? outputPanel(result, askFor(result), true) : null;

      if (panel) panel.remove();
      if (next) wrapper.append(next);
      panel = next;
      button.disabled = false;
      button.textContent = "▶ Run";
    });
    tools.append(button);
  }

  tools.append(copyButton(() => editor?.text() ?? current, `Copy ${block.lang || "code"}`));

  return wrapper;
}

/**
 * "Output ✓ ran in 0.1 s" with what it printed, or the error, or why it wasn't run; crashes and timeouts can offer `ask`.
 * `fresh` (a run you just started) makes the ask button fade in and pulse once, so it's noticed.
 */
function outputPanel(run: CodeRun, ask?: () => void, fresh = false): HTMLElement
{
  const panel = el("div", { className: `code-output ${run.status}` });
  const seconds = run.ms === undefined ? "" : run.ms < 10 ? " in under 0.01 s" : ` in ${(run.ms / 1000).toFixed(run.ms < 100 ? 2 : 1)} s`;
  const heading: Record<CodeRun["status"], string> = {
    ok: `Output ✓ ran${seconds}`,
    error: "✗ Crashed",
    timeout: "Stopped: ran for more than 5 seconds",
    skipped: `Not run: ${run.note ?? ""}`,
    unsupported: `Not run: ${run.note ?? ""}`,
  };

  const head = el("div", { className: "code-output-head" });
  const label = el("span", { text: heading[run.status] });

  // Blocks in one answer share a Python session, so say when this one ran after others.
  if (run.after && run.status !== "skipped" && run.status !== "unsupported")
  {
    label.append(el("span", { className: "code-after", text: ` · after ${run.after === 1 ? "the Python block" : `the ${run.after} Python blocks`} above` }));
    label.title = "Code blocks in one answer run in order in one Python session, so this block could use what the blocks above defined.";
  }

  head.append(label);

  if (ask && (run.status === "error" || run.status === "timeout"))
  {
    const button = el("button", { className: `small ask-error-btn${fresh ? " fresh" : ""}`, text: "Ask about this error" });

    button.type = "button";
    button.title = "Send this code and the error to the model and ask what's wrong";
    button.addEventListener("click", ask);
    head.append(button);
  }

  panel.append(head);

  const text = [run.output.trimEnd(), run.error ?? ""].filter(Boolean).join("\n");

  if (text) panel.append(el("pre", { text }));
  else if (run.status === "ok") panel.append(el("pre", { className: "empty", text: "(printed nothing)" }));

  return panel;
}

function renderTable(header: Inline[][], rows: Inline[][][]): HTMLElement
{
  const table = el("table");
  const headRow = el("tr");

  header.forEach((cell) => headRow.append(withInline(el("th"), cell)));
  table.append(el("thead"), el("tbody"));
  table.tHead!.append(headRow);

  for (const row of rows)
  {
    const tr = el("tr");

    row.forEach((cell) => tr.append(withInline(el("td"), cell)));
    table.tBodies[0].append(tr);
  }

  // Wide tables scroll sideways instead of stretching the chat.
  const scroller = el("div", { className: "table-scroll" });

  scroller.append(table);

  return scroller;
}

// ---------- Inline ----------

function withInline<T extends HTMLElement>(element: T, parts: Inline[]): T
{
  parts.forEach((part) => element.append(renderInline(part)));

  return element;
}

function renderInline(part: Inline): Node
{
  switch (part.kind)
  {
    case "text":
      return document.createTextNode(part.text);

    case "code":
      return el("code", { className: "inline-code", text: part.text });

    case "bold":
      return withInline(el("strong"), part.children);

    case "italic":
      return withInline(el("em"), part.children);

    case "strike":
      return withInline(el("s"), part.children);

    case "break":
      return el("br");

    case "link":
    {
      const link = withInline(el("a"), part.children);

      // Only http(s) links reach here (see markdown.ts). They open in a new tab, without referrer.
      link.href = part.href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.title = part.href;

      return link;
    }
  }
}
