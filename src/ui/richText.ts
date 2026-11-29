/**
 * Renders an answer's markdown as DOM nodes: headings, paragraphs, lists, quotes, tables,
 * rules, code blocks with copy buttons, and inline bold/italic/code/links.
 * Text is only ever set with textContent, so model output can never inject HTML.
 *
 * @module
 */
import { notRunReason, PYTHON_LANGS, type CodeRun } from "../checks";
import { parseMarkdown, type Block, type Inline } from "../markdown";
import { copyButton, el } from "./widgets";

/** Extras for rendering an answer: code-run results and the ▶ Run handler. */
export interface RichTextOptions
{
  /** Results of running the answer's Python, shown under each code block (by block number). */
  codeRuns?: readonly CodeRun[];
  /** Runs Python block `block` again (with the blocks before it); adds a ▶ Run button when given. */
  onRun?: (block: number) => Promise<CodeRun | undefined>;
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

function renderCode(block: Extract<Block, { kind: "code" }>, index: number, options: RichTextOptions): HTMLElement
{
  // Header: the language, a ▶ Run button for Python, and a copy button once the block has finished streaming in.
  const head = el("div", { className: "code-head" });
  const tools = el("span", { className: "code-tools" });
  const isPython = PYTHON_LANGS.has(block.lang.toLowerCase());

  head.append(el("span", { text: block.lang || "code" }), tools);

  // The code itself.
  const code = el("code", { text: block.code });

  if (block.lang) code.dataset.lang = block.lang;

  const pre = el("pre");
  const wrapper = el("div", { className: "code-block" });

  pre.append(code);
  wrapper.append(head, pre);

  // Output of running it, under the code.
  const run = options.codeRuns?.find((r) => r.block === index);
  let panel = run ? outputPanel(run) : null;

  if (panel) wrapper.append(panel);

  if (block.complete && isPython && options.onRun)
  {
    const button = el("button", { className: "small run-btn", text: "▶ Run" });

    button.type = "button";
    button.title = "Run this code in your browser (no internet, stopped after 5 s)";
    button.addEventListener("click", async () =>
    {
      button.disabled = true;
      button.textContent = "Running…";

      // A failure here is Python itself not loading, not the code crashing.
      const result = await options.onRun!(index).catch((e: unknown): CodeRun => ({
        block: index, status: "skipped", output: "", note: notRunReason(e),
      }));
      const next = result ? outputPanel(result) : null;

      if (panel) panel.remove();
      if (next) wrapper.append(next);
      panel = next;
      button.disabled = false;
      button.textContent = "▶ Run";
    });
    tools.append(button);
  }

  if (block.complete) tools.append(copyButton(() => block.code, `Copy ${block.lang || "code"}`));

  return wrapper;
}

/** "Output ✓ ran in 0.1 s" with what it printed, or the error, or why it wasn't run. */
function outputPanel(run: CodeRun): HTMLElement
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

  panel.append(el("div", { className: "code-output-head", text: heading[run.status] }));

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
