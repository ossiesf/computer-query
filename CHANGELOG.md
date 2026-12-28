---
title: Changelog
---

# Changelog

What changed, newest first. Dates are when the work was done.

## 2026-12-28

### Added
- **Feedback link at the top of every page** (chat, Compare, Network, About). It opens a short GitHub form in a new tab: what you were doing, what you think, and which browser. It's a plain link: the app itself still has no form and sends nothing. No GitHub account? The email address is on the About page.

### Changed
- The chat's page links now sit beside the title, as on the other pages, so the model menu and buttons still fit on one row.
- **New address: [ossie.dev/computer-query](https://ossie.dev/computer-query/).** Links in the README, guide, About page and regression checklist point there; the old github.io address redirects.
- **Privacy wording made exact:** chats never leave your device, and the host (Cloudflare) counts page visits anonymously with cookie-free Web Analytics. The footer now reads "Your chats stay on your device."

## 2026-12-16

### Added
- **New models: Qwen3.5 4B, Qwen3.5 2B and Gemma 4 E2B** in the model menu (and on the Compare page). Qwen3.5 can Think. Gemma 4 can't Think here, and its browser build holds at most 4,096 tokens of chat. All three are new to the browser and *untested on the real model* until the regression pass. Auto's pick is unchanged.

### Changed
- WebLLM 0.2.79 → 0.2.89, which adds these models.
- **Think waits for the model:** the Think button is disabled until a model has loaded, and while another one loads.
- **Qwen3.5 thinks with its own recommended sampling** (temperature 1.0, top-p 0.95, presence penalty 1.5, from its model card), meant to curb reasoning that loops; Qwen3 keeps 0.6 / 0.95. Also on the Compare page. *Untested on the real model.*
- **Plainer loading status:** WebLLM's "Fetching param cache[54/78]: 1641MB fetched…" now reads as two lines: "Downloading the model: 1.6 of about 2.2 GB (72%)" and "This happens once. Next time it loads from your browser in a few seconds." Later load steps get plain wording too.

## 2026-12-08

### Changed
- **README cut to the basics:** what it does, privacy, how it works, and how to run it, with a GIF of the Network page. The script list, file map, answer-pipeline table and style rules moved to `docs/ARCHITECTURE.md`.

## 2026-12-02

### Added
- **About page:** what the app is, who made it, and contact links (LinkedIn, GitHub, email, GitHub Issues), linked from every page.
- **Network page, rebuilt as a diagram:** input → layer 1 → layer 2 → output, left to right, with a line for every weight (teal positive, coral negative) that glows with the signal it's carrying as you draw, a pulse through the layers when you lift the pen, and a neuron inspector (click a neuron: a 28×28 picture of a layer-1 neuron's weights, or a later neuron's biggest contributions and bias). Plus a short "What are weights?" explanation.
- **Compare: a model menu** that shows which model is loaded; picking one there doesn't change the chat's. Answers' facts name the model.
- **Compare page:** two copies of the model, A with the default settings and B with your settings (instructions or presets, temperature, top-p, max tokens, Think), answering the same question side by side or talking to each other for 2–10 turns, with an optional playful **bicker mode** (Ada and Bix disagree; told not to insult anyone).
- **Inside a network:** draw a digit and watch a 784→32→16→10 network respond layer by layer, with what it sees (28×28) and a probability per digit. Trained in PyTorch (`training/digits/train.py`, about 96% on MNIST's test set), run in the browser, checked against PyTorch's own predictions. Works without a GPU; the "browser not supported" message links to it.
- Links to both pages at the top of the chat.

### Changed
- **Code isn't run automatically when your question included pasted text** (pasted pages or documents can carry instructions aimed at the model). The output says why, and ▶ Run still works. Ask about this error still runs automatically.
- A code block that ran after other blocks in the same answer says so ("after the Python block above"), since they share one Python session.
- The README and guide say what's supported: Chrome on macOS is tested; other WebGPU browsers may work.

## 2026-11-30

### Added
- **Thinking sampling:** with Think on, requests use Qwen's recommended reasoning settings (temperature 0.6, top-p 0.95; its model card warns that greedy decoding causes endless repetition while thinking), unless you've changed Temperature or Top-p.
- **Temperature warning:** above 1.2 the slider warns that small models start writing nonsense.
- **Restore defaults** at the top of Settings (asks once): every setting back to its default; notes, chat and downloaded models kept.
- **"Browser not supported" message.** A browser without WebGPU, without a usable graphics chip, or too old to run the app's code now gets a full-page message saying why and what to use instead (older Safari versions are named, with the version to update to), instead of a page stuck on "Starting…" or a status line. The check is in the page itself, so it works even when the app's code can't load.

### Security
- **Python from answers now runs in a real sandbox:** a hidden frame with no origin of its own, whose security policy allows network requests only to the app's own Python files, with the Python worker inside it. Before, code written to slip past the checks could send data out (through the cache API or a second worker) and could read or delete the site's other storage, such as downloaded models. A regression test keeps those escape attempts failing.

## 2026-11-29

### Added
- **Editable code.** Every code block in an answer has **Edit**: it opens a code editor (CodeMirror, with Python highlighting, line numbers, undo, auto-indent and bracket matching), loaded the first time you use it. **▶ Run** (or Ctrl/Cmd+Enter) runs your version; **Done** or Escape keeps it; **Reset** brings back the model's code. Edited blocks are marked "edited"; your edits and their latest output are saved with the chat. The model doesn't see your edits.

- **Ask about this error.** A crash or timeout offers a button that sends the model a question with the code as it ran (edits included), its output and the error, in one click. When a run you started crashes, the button fades in and pulses twice so it isn't missed (no animation with reduced motion).

### Fixed
- When Python can't load (for example, `npm install` not run in a dev copy), code shows "Not run: Python didn't load" instead of "✗ Crashed", and the model isn't asked to fix code that never ran. The dev server warns at startup when Pyodide isn't installed.

## 2026-11-28

### Added
- **Tool checks on answers.** Python code in answers runs in the browser (Pyodide in a background worker: no network, no `input()`, 5-second limit), with output under each block and a ▶ Run button; a crash sends the error to the model for one fix, and the first attempt is kept. A calculator recomputes calculations written in answers and asks the model for one fix if one is wrong; corrections are shown, never silent. Both can be turned off in Settings → Checking answers.
- **Long-chat memory.** Default context window raised to 16,384 tokens (up to 32,768, capped by model and device); history is packed by token budget instead of a fixed count; exchanges that no longer fit are summarized into a running summary; older exchanges relevant to the new question are brought back; a question too long to fit goes back to the input box.
- **Live reasoning view.** With Think on, the reasoning streams into its own area above the answer and collapses when the answer starts.
- **Facts table** under each reply (model, Think, tokens, speed, time to first word, checks, context), collapsed to one line by default.
- **Documentation:** user guide, architecture overview, this changelog, and API docs generated from the code with TypeDoc (`npm run docs`), published with the site.

### Changed
- The note under the input is two lines ("Preview" removed).
- List numbers and bullets use the accent color.
- Streaming answers render at most once per screen frame; the chat only follows new text while you're at the bottom.
- Scrollbars are thin and match the theme.
- **Code reorganized by feature** (no behavior change): 39 source files down to 28. `repeat`, `style` → `respond`; `calc`, `codeCheck` and the answer-check loop → `checks`; `thinking` → `markdown`; the small UI parts → `ui/widgets`; dev mode's six files → four. The check loop and the summary step moved out of `app.ts` into pure, unit-tested functions (`checkAnswer`, `updateDigest`).

## 2026-11-27

### Added
- **Clear chat** button in the header (asks once); clearing also deletes the sent-message (↑) history.
- **Pasted attachments:** a large paste becomes a chip above the input; the model gets the question followed by the pasted text.

## 2026-11-24

### Added
- Published on GitHub Pages; CI deploys after all checks pass. MIT license. Preview notice.

## 2026-11-22 – 2026-11-23

### Added
- Full markdown rendering (headings, lists, tables, quotes, links) using `marked`'s parser; code blocks stay whole and sit in a darker box.
- Animated waiting dots before the first words; **Stop** inside the reply being written.
- Copy buttons as an icon.
- Code style enforced by ESLint (Allman braces, blank lines between steps).

### Changed
- **The ship's-computer voice is off by default** (decision 2026-11-22): no system prompt, no canned replies, no style check. All of it stays available in Settings.

### Fixed
- A ``` in a sentence no longer splits later code blocks.

## 2026-11-19 – 2026-11-21

### Added
- **Repeat guard:** an answer that copies the previous one onto a new question is asked again without the chat history.
- Model-based style check with up to two model fixes (for the ship's-computer voice).
- ↑/↓ sent-message history; Markdown code blocks with copy buttons.

## 2026-11-18

### Added
- First version: an in-browser chat with WebLLM and WebGPU, model choice by device and a model picker, automatic fallback to a smaller model, Think toggle (Qwen3), settings with explanations of sampling, notes and slash commands, dev mode with load timings, unit and browser tests.
