/**
 * The small parts of the screen and the DOM helpers they share: element helpers, copy buttons and
 * icons, the ask-once confirm button, the Think button, the model menu, and pasted-text chips.
 * Text is always set with textContent; nothing here builds HTML from model output.
 *
 * @module
 */
import { describeSize, type Attachment } from "../attachments";
import type { Settings } from "../types";

// ---------- DOM helpers ----------

/** Gets an element by ID, or throws if the HTML is missing it. */
export function byId<T extends HTMLElement = HTMLElement>(id: string): T
{
  const element = document.getElementById(id);

  if (!element) throw new Error(`Missing element #${id}`);

  return element as T;
}

/** Escapes text for the few places that build HTML strings (never used for model output). */
export function escapeHtml(text: string): string
{
  return text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

/** Creates an element with optional class and text. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: { className?: string; text?: string } = {},
): HTMLElementTagNameMap[K]
{
  const element = document.createElement(tag);

  if (options.className) element.className = options.className;
  if (options.text !== undefined) element.textContent = options.text;

  return element;
}

/** Triggers a browser download of generated text. */
export function downloadFile(filename: string, contents: string, type: string): void
{
  const link = el("a");

  link.href = URL.createObjectURL(new Blob([contents], { type }));
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** Today's date as YYYY-MM-DD, for file names. */
export function today(): string
{
  return new Date().toISOString().slice(0, 10);
}

/** 1234 → "1.2" */
export function seconds(ms: number | null | undefined): string
{
  return ms == null ? "" : (ms / 1000).toFixed(1);
}

// ---------- Copy buttons and icons ----------

/** Copies text to the clipboard; falls back to a hidden textarea where the Clipboard API isn't allowed. */
export async function copyText(text: string): Promise<boolean>
{
  try
  {
    await navigator.clipboard.writeText(text);

    return true;
  }
  catch
  {
    // Older method: works without a secure context (e.g. a file:// page).
    const area = el("textarea");

    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();

    const ok = document.execCommand("copy");

    area.remove();

    return ok;
  }
}

const SVG = "http://www.w3.org/2000/svg";

/** Two overlapping sheets: the back one as an outline, the front one as a rounded rectangle. */
const COPY_ICON = ["M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1", "rect:9,9,13,13,2"];
const CHECK_ICON = ["M20 6 9 17l-5-5"];
/** A page with lines, for pasted-text chips. */
const DOCUMENT_ICON = ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", "M14 2v6h6", "M8 13h8", "M8 17h6"];

/** Builds a 24×24 line icon from path data (or "rect:x,y,w,h,r"), without using innerHTML. */
function icon(shapes: readonly string[]): SVGSVGElement
{
  const svg = document.createElementNS(SVG, "svg");

  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");

  for (const shape of shapes)
  {
    if (shape.startsWith("rect:"))
    {
      const [x, y, width, height, r] = shape.slice(5).split(",");
      const rect = document.createElementNS(SVG, "rect");

      Object.entries({ x, y, width, height, rx: r }).forEach(([k, v]) => rect.setAttribute(k, v));
      svg.append(rect);
    }
    else
    {
      const path = document.createElementNS(SVG, "path");

      path.setAttribute("d", shape);
      svg.append(path);
    }
  }

  return svg;
}

/** A small copy button (an icon of two sheets) that shows a check mark for a moment after a click. */
export function copyButton(getText: () => string, label: string): HTMLButtonElement
{
  const button = el("button", { className: "small copy-btn" });

  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.append(icon(COPY_ICON));

  button.addEventListener("click", async () =>
  {
    const ok = await copyText(getText());
    const result = ok ? "Copied" : "Couldn't copy";

    // Show the result in the icon and the accessible name, then go back.
    button.replaceChildren(ok ? icon(CHECK_ICON) : document.createTextNode("!"));
    button.title = result;
    button.setAttribute("aria-label", result);

    setTimeout(() =>
    {
      button.replaceChildren(icon(COPY_ICON));
      button.title = label;
      button.setAttribute("aria-label", label);
    }, 1500);
  });

  return button;
}

/** The pasted-text chip's icon. */
function documentIcon(): SVGSVGElement
{
  const svg = icon(DOCUMENT_ICON);

  svg.classList.add("att-icon");

  return svg;
}

// ---------- Confirm button ----------

/** How long the button waits for the second click. */
export const CONFIRM_WINDOW_MS = 4000;

/**
 * Makes `button` ask `question` on the first click and run `onConfirm` on a second click within
 * CONFIRM_WINDOW_MS. Tabbing away cancels.
 */
export function confirmOnSecondClick(button: HTMLButtonElement, question: string, onConfirm: () => void): void
{
  const label = button.textContent ?? "";
  let timer: ReturnType<typeof setTimeout> | null = null;

  const restore = () =>
  {
    if (timer) clearTimeout(timer);
    timer = null;
    button.textContent = label;
    button.classList.remove("confirming");
  };

  button.addEventListener("click", () =>
  {
    // Second click: do it.
    if (timer)
    {
      restore();
      onConfirm();

      return;
    }

    // First click: ask, and give up after a few seconds.
    button.textContent = question;
    button.classList.add("confirming");
    timer = setTimeout(restore, CONFIRM_WINDOW_MS);
  });

  // Leaving the button (Tab away) cancels the question.
  button.addEventListener("blur", restore);
}

// ---------- Think button ----------

/** The Think button under the input: shows on/off, and switches models when needed. */
export class ThinkToggle
{
  constructor(
    private readonly button: HTMLButtonElement,
    private readonly stateLabel: HTMLElement,
    onClick: () => void,
  )
  {
    button.addEventListener("click", onClick);
  }

  /**
   * `on` is the saved setting; `supported` is whether the model in use can reason (Qwen3 and Qwen3.5);
   * `ready` is false while a model is loading or none has loaded, when the button is disabled.
   * Once ready, clicking it with a model that can't reason switches to one that can.
   */
  update(on: boolean, supported: boolean, modelName: string, ready = true): void
  {
    this.button.setAttribute("aria-pressed", String(on));
    this.button.disabled = !ready;
    this.stateLabel.textContent = on ? "on" : "off";
    this.button.title = !ready
      ? "Available once the model has loaded."
      : on
        ? supported
          ? "Reasoning step by step before answering (slower, often more accurate). Click to turn off."
          : `${modelName} can't reason step by step. Load a Qwen model to use Think, or click to turn it off.`
        : supported
          ? "Answer immediately. Click to reason step by step first."
          : `${modelName} can't reason step by step. Click to switch to Qwen3 1.7B, which can.`;
  }
}

// ---------- Model menu ----------

/** One entry in the model menu. */
export interface PickerOption
{
  value: Settings["model"];
  label: string;
}

/** The model menu in the header: Auto (with its pick) or a specific model, with size and download state. */
export class ModelPicker
{
  constructor(
    private readonly select: HTMLSelectElement,
    onChange: (value: Settings["model"]) => void,
  )
  {
    select.addEventListener("change", () => onChange(select.value as Settings["model"]));
  }

  /** Fills the menu and selects `selected`. */
  setOptions(options: PickerOption[], selected: Settings["model"]): void
  {
    this.select.textContent = "";

    for (const option of options)
    {
      const element = el("option", { text: option.label });

      element.value = option.value;
      this.select.append(element);
    }

    this.select.value = selected;
  }

  /** Selects a value without rebuilding the menu. */
  setValue(value: Settings["model"]): void
  {
    this.select.value = value;
  }

  /** Disables the menu while a model loads. */
  setDisabled(disabled: boolean): void
  {
    this.select.disabled = disabled;
  }
}

// ---------- Pasted-text chips ----------

/** A chip for a pasted text; with `onRemove` it gets a × button (above the input, before sending). */
export function attachmentChip(attachment: Attachment, onRemove?: () => void): HTMLElement
{
  // The clickable part: icon, name, size.
  const summary = el("summary");

  summary.append(documentIcon(), el("span", { className: "att-name", text: attachment.name }));
  summary.append(el("span", { className: "att-size", text: describeSize(attachment.text) }));

  // The preview, shown when the chip is opened.
  const preview = el("pre", { className: "att-preview", text: attachment.text });
  const details = el("details", { className: "att-chip" });

  details.append(summary, preview);

  if (!onRemove) return details;

  // Before sending: a × to remove it.
  const remove = el("button", { className: "att-remove", text: "×" });
  const wrapper = el("div", { className: "att-item" });

  remove.type = "button";
  remove.setAttribute("aria-label", `Remove ${attachment.name}`);
  remove.title = `Remove ${attachment.name}`;
  remove.addEventListener("click", onRemove);
  wrapper.append(details, remove);

  return wrapper;
}
