/**
 * The code editor for editing a code block in an answer: CodeMirror with Python highlighting,
 * line numbers, undo, bracket matching and auto-indent, themed to match the app.
 * Loaded on first use (a separate chunk), so the chat itself doesn't download it.
 *
 * @module
 */
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { python } from "@codemirror/lang-python";
import { bracketMatching, HighlightStyle, indentOnInput, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { drawSelection, EditorView, highlightActiveLine, keymap, lineNumbers } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { PYTHON_LANGS } from "../checks";

/** What the editor reports back while you type. */
export interface CodeEditorOptions
{
  /** Python gets syntax highlighting; other languages are edited as plain text. */
  lang: string;
  /** Ctrl/Cmd+Enter: run the code being edited. */
  onRun?: () => void;
  /** Escape: finish editing. */
  onDone: () => void;
}

/** A live editor: read its text, focus it, or remove it. */
export interface CodeEditor
{
  /** The code as it is now. */
  text(): string;
  /** Puts the cursor in the editor. */
  focus(): void;
  /** Removes the editor from the page. */
  destroy(): void;
}

/** Colors from the app's theme (styles.css variables), so the editor looks like the code block it replaces. */
const theme = EditorView.theme({
  "&": { fontSize: "13px", backgroundColor: "var(--code-bg)", color: "var(--text)" },
  "&.cm-focused": { outline: "none" },
  ".cm-content": { fontFamily: "ui-monospace, Menlo, Consolas, monospace", padding: "10px 0", caretColor: "var(--accent)" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "1.5" },
  ".cm-gutters": { backgroundColor: "var(--code-bg)", color: "var(--muted)", border: "none" },
  ".cm-activeLine": { backgroundColor: "rgba(95, 211, 198, 0.06)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--text)" },
  ".cm-cursor": { borderLeftColor: "var(--accent)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "rgba(95, 211, 198, 0.22)" },
  ".cm-matchingBracket": { backgroundColor: "rgba(95, 211, 198, 0.2)", outline: "none" },
}, { dark: true });

/** Syntax colors: muted, so code reads like the rest of the app rather than a rainbow. */
const highlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.definitionKeyword, tags.operatorKeyword], color: "#c792ea" },
  { tag: [tags.string, tags.special(tags.string)], color: "#a5d6a7" },
  { tag: [tags.number, tags.bool, tags.null], color: "#f2b880" },
  { tag: tags.comment, color: "var(--muted)", fontStyle: "italic" },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: "var(--accent)" },
  { tag: [tags.className, tags.definition(tags.variableName)], color: "#82aaff" },
]);

/** Replaces `host`'s contents with an editor holding `code`. */
export function createCodeEditor(host: HTMLElement, code: string, options: CodeEditorOptions): CodeEditor
{
  const keys = keymap.of([
    { key: "Mod-Enter", run: () => (options.onRun?.(), true) },
    { key: "Escape", run: () => (options.onDone(), true) },
    ...closeBracketsKeymap,
    ...historyKeymap,
    indentWithTab,
    ...defaultKeymap,
  ]);
  const isPython = PYTHON_LANGS.has(options.lang.toLowerCase());

  const view = new EditorView({
    parent: host,
    state: EditorState.create({
      doc: code,
      extensions: [
        lineNumbers(),
        history(),
        drawSelection(),
        highlightActiveLine(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        indentUnit.of("    "),
        EditorState.tabSize.of(4),
        keys,
        theme,
        syntaxHighlighting(highlight),
        ...(isPython ? [python()] : []),
        EditorView.contentAttributes.of({ "aria-label": "Code editor" }),
      ],
    }),
  });

  return {
    text: () => view.state.doc.toString(),
    focus: () => view.focus(),
    destroy: () => view.destroy(),
  };
}
