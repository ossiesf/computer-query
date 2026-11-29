/**
 * The input box: Enter to send, Shift+Enter for a new line, ↑/↓ for previously sent messages,
 * the slash-command menu, and pasted attachments (a large paste becomes a chip above the box).
 *
 * @module
 */
import { shouldAttach, tooLongForContext, type Attachment } from "../attachments";
import { suggestionsFor, type Suggestion } from "../commands";
import { HistoryCursor } from "../inputHistory";
import { attachmentChip, el } from "./widgets";

/** The page elements the input box uses. */
export interface ComposerElements
{
  form: HTMLFormElement;
  input: HTMLTextAreaElement;
  menu: HTMLUListElement;
  sendButton: HTMLButtonElement;
  /** Row above the input where pasted attachments appear. */
  attachments: HTMLElement;
}

/**
 * The input box: Enter to send, Shift+Enter for a new line, ↑/↓ history, the slash-command menu,
 * and large pastes as attachment chips.
 */
export class Composer
{
  private items: Suggestion[] = [];
  private active = 0;
  private readonly history: HistoryCursor;

  /** Large pastes waiting to be sent with the next query. */
  private pending: Attachment[] = [];
  private pasteCount = 0;

  constructor(
    private readonly ui: ComposerElements,
    /** Saved notes, so /forget can autocomplete them. */
    private readonly notes: () => readonly string[],
    sentMessages: () => readonly string[],
    /** Called with the typed text and any pasted attachments when a message is sent. */
    private readonly onSubmit: (text: string, attachments: Attachment[]) => void,
    /** The loaded model's context window in tokens, for the "too long" warning. */
    private readonly contextTokens: () => number,
  )
  {
    this.history = new HistoryCursor(sentMessages);
    ui.input.addEventListener("paste", (e) => this.onPaste(e));
    ui.form.addEventListener("submit", (e) =>
    {
      e.preventDefault();
      this.submit();
    });
    ui.input.addEventListener("input", () =>
    {
      this.history.reset(); // typing ends history browsing
      this.active = 0;
      this.updateMenu();
    });
    ui.input.addEventListener("focus", () => this.updateMenu());
    ui.input.addEventListener("blur", () => this.hideMenu());
    ui.input.addEventListener("keydown", (e) => this.onKeydown(e));
  }

  /** Puts the cursor in the input box. */
  focus(): void
  {
    this.ui.input.focus();
  }

  /** While busy, Send is disabled. (Stopping a reply is done from the reply itself.) */
  setBusy(busy: boolean): void
  {
    this.ui.sendButton.disabled = busy;
  }

  /** Puts a question that wasn't sent back in the box, with its attachments. */
  restore(text: string, attachments: Attachment[]): void
  {
    this.ui.input.value = text;
    this.pending = [...attachments, ...this.pending];
    this.pasteCount = Math.max(this.pasteCount, this.pending.length);
    this.renderAttachments();
    this.focus();
  }

  /** Stop ↑/↓ browsing (e.g. after the history was cleared). */
  resetHistory(): void
  {
    this.history.reset();
  }

  /** Sends what's in the box (and pending attachments, unless it's a /command), then clears it. */
  private submit(): void
  {
    const text = this.ui.input.value.trim();
    const isCommand = text.startsWith("/");

    if (this.ui.sendButton.disabled) return;
    if (!text && this.pending.length === 0) return;

    this.ui.input.value = "";
    this.history.reset();
    this.hideMenu();

    // A /command never takes the attachments; they wait for the next query.
    if (isCommand) return this.onSubmit(text, []);

    const attachments = this.pending;

    this.pending = [];
    this.renderAttachments();
    this.onSubmit(text, attachments);
  }

  // ---------- Pasted attachments ----------

  /** A large paste becomes an attachment chip instead of text in the box. Typing never does. */
  private onPaste(e: ClipboardEvent): void
  {
    const text = e.clipboardData?.getData("text/plain") ?? "";

    if (!shouldAttach(text)) return;

    e.preventDefault();

    if (this.pending.length === 0) this.pasteCount = 0;

    this.pasteCount++;
    this.pending.push({ name: `Pasted text ${this.pasteCount}`, text });
    this.renderAttachments();
  }

  /** Removes one pending attachment. */
  private removeAttachment(attachment: Attachment): void
  {
    this.pending = this.pending.filter((a) => a !== attachment);
    this.renderAttachments();
    this.focus();
  }

  /** Draws the pending attachment chips, with a warning if they may not fit the context. */
  private renderAttachments(): void
  {
    const row = this.ui.attachments;

    row.replaceChildren(...this.pending.map((a) => attachmentChip(a, () => this.removeAttachment(a))));
    row.hidden = this.pending.length === 0;

    // Warn (don't block) when the pasted text may not fit in the model's memory.
    if (tooLongForContext(this.pending, this.contextTokens()))
    {
      const tokens = this.contextTokens().toLocaleString();

      row.append(el("p", {
        className: "att-warning",
        text: `This may be too long for the model's ${tokens}-token context. Try a shorter paste, or a larger context in Settings.`,
      }));
    }
  }

  /** Keyboard handling: Enter, ↑/↓ (history or menu), Tab and Escape for the menu, Backspace for chips. */
  private onKeydown(e: KeyboardEvent): void
  {
    const menuOpen = !this.ui.menu.hidden && this.items.length > 0;

    if (menuOpen)
    {
      switch (e.key)
      {
        case "ArrowDown":
          e.preventDefault();
          this.active = (this.active + 1) % this.items.length;

          return this.updateMenu();
        case "ArrowUp":
          e.preventDefault();
          this.active = (this.active - 1 + this.items.length) % this.items.length;

          return this.updateMenu();
        case "Tab":
          e.preventDefault();

          return this.accept({ run: false });
        case "Escape":
          e.preventDefault();

          return this.hideMenu();
        case "Enter":
          if (e.shiftKey) return;
          e.preventDefault();

          return this.accept({ run: true });
      }
    }

    if (e.key === "Enter" && !e.shiftKey)
    {
      e.preventDefault();
      this.submit();

      return;
    }

    // Backspace in an empty box removes the last attachment.
    if (e.key === "Backspace" && this.ui.input.value === "" && this.pending.length > 0)
    {
      e.preventDefault();
      this.removeAttachment(this.pending.at(-1)!);

      return;
    }

    // ↑ on the first line / ↓ on the last line browse sent messages; elsewhere they move the cursor as usual.
    if (e.key === "ArrowUp" && !hasModifier(e) && this.caretOnFirstLine())
    {
      const older = this.history.older(this.ui.input.value);

      if (older !== null)
      {
        e.preventDefault();
        this.showFromHistory(older);
      }
    }
    else if (e.key === "ArrowDown" && !hasModifier(e) && this.caretOnLastLine() && this.history.browsing)
    {
      e.preventDefault();
      this.showFromHistory(this.history.newer() ?? "");
    }
  }

  /** Puts a history entry in the box, cursor at the end. */
  private showFromHistory(text: string): void
  {
    this.ui.input.value = text;
    this.ui.input.setSelectionRange(text.length, text.length);
    this.hideMenu(); // a recalled "/command" shouldn't open the menu and capture the next ↑
  }

  /** True if the cursor is on the first line (so ↑ goes to history, not up a line). */
  private caretOnFirstLine(): boolean
  {
    const { value, selectionStart, selectionEnd } = this.ui.input;

    return selectionStart === selectionEnd && !value.slice(0, selectionStart).includes("\n");
  }

  /** True if the cursor is on the last line (so ↓ goes to history, not down a line). */
  private caretOnLastLine(): boolean
  {
    const { value, selectionStart, selectionEnd } = this.ui.input;

    return selectionStart === selectionEnd && !value.slice(selectionEnd).includes("\n");
  }

  /** Puts the highlighted suggestion in the input; runs it if it needs no argument. */
  private accept({ run }: { run: boolean }): void
  {
    const suggestion = this.items[this.active];

    if (!suggestion) return;
    this.ui.input.value = suggestion.insert;
    this.ui.input.setSelectionRange(suggestion.insert.length, suggestion.insert.length);
    this.active = 0;
    if (run && suggestion.runOnEnter) this.submit();
    else this.updateMenu(); // e.g. "/forget " now lists the notes
  }

  /** Shows the slash-command menu for what's typed, or hides it. */
  private updateMenu(): void
  {
    this.items = suggestionsFor(this.ui.input.value, this.notes());
    if (this.items.length === 0) return this.hideMenu();
    this.active = Math.min(this.active, this.items.length - 1);

    const { menu, input } = this.ui;

    menu.textContent = "";
    this.items.forEach((item, i) => menu.append(this.menuItem(item, i)));
    menu.hidden = false;
    input.setAttribute("aria-expanded", "true");
    input.setAttribute("aria-activedescendant", `cmd-option-${this.active}`);
    menu.children[this.active]?.scrollIntoView({ block: "nearest" });
  }

  /** One clickable row of the slash-command menu. */
  private menuItem(item: Suggestion, index: number): HTMLLIElement
  {
    const li = el("li");

    li.id = `cmd-option-${index}`;
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", String(index === this.active));
    li.append(el("span", { className: "cmd", text: item.label }), el("span", { className: "desc", text: item.description }));
    if (index === this.active) li.append(el("span", { className: "keys", text: "Tab · Enter" }));
    li.addEventListener("mousedown", (e) => e.preventDefault()); // keep focus in the input
    li.addEventListener("click", () =>
    {
      this.active = index;
      this.accept({ run: true });
    });

    return li;
  }

  /** Hides the slash-command menu. */
  private hideMenu(): void
  {
    this.items = [];
    this.ui.menu.hidden = true;
    this.ui.input.setAttribute("aria-expanded", "false");
    this.ui.input.removeAttribute("aria-activedescendant");
  }
}

function hasModifier(e: KeyboardEvent): boolean
{
  return e.shiftKey || e.altKey || e.ctrlKey || e.metaKey;
}
