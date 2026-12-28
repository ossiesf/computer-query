---
title: Architecture
---

# Architecture

How Computer Query is put together, and what happens when you ask a question. The rules for changing the code are in `CLAUDE.md`; every module, function and type is documented in the API pages of this site.

## Pages

| Page | Entry | What it is |
|---|---|---|
| Chat | `index.html` → `src/main.ts` → `app.ts` | The assistant; everything below is about this page unless it says otherwise |
| Compare | `compare.html` → `src/compare/page.ts` | Two speakers on one model: pure logic in `compare/dialogue.ts`, reusing `engine`, `models`, `storage` (read-only, for the chat's model choice) and `ui/richText` |
| About | `about.html` → `src/about.ts` | Static text about the app and its author, with contact links (LinkedIn, GitHub, email, GitHub Issues); no form, no script beyond the shared styles |
| Network | `network.html` → `src/network/page.ts` | A 784→32→16→10 digit network trained by `training/digits/train.py` (PyTorch) and run in the browser by `network/mlp.ts`; a unit test checks it matches PyTorch's predictions on 100 test digits. No WebGPU needed |

## Layers

| Layer | Modules | Rule |
|---|---|---|
| **Pure logic** | `respond`, `checks`, `context`, `conversation`, `markdown`, `attachments`, `replyFacts`, `commands`, `models`, `inputHistory`, `dev/loads` (timer), `dev/styleLog` (summaries) | No DOM, no browser APIs. All decisions live here, and all of it is unit-tested |
| **Wrappers** | `engine` (WebLLM), `device`, `storage`, `dev/devDb`, `python/pythonRunner`, `python/sandbox` | Thin; side effects only |
| **UI** | `ui/*`: `chatView`, `richText`, `composer`, `settingsDialog`, `codeEditor` (CodeMirror, loaded on first Edit), and `widgets` for the small parts | One class per large part of the screen. Model output is only ever set as text, never HTML |
| **Wiring** | `app` | Calls the pure modules in order and connects the UI; makes no decisions of its own |
| **Dev only** | `dev/devView`, `dev/loads`, `dev/styleLog` | Constructed only with `?dev=1` |

## What happens when you ask a question

```
Composer (Enter)
  → App.handleInput         /command? run it. Otherwise:
  → App.ask                 add the question to the chat
  → App.buildRequest        context.packContext: system message (+ notes, + summary),
                            recalled older exchanges, recent exchanges within the token budget,
                            the question (+ pasted text). Too long? → back to the box.
  → App.reply
      → respond.generateStyledReply
          1. answer        engine.LocalModel.generate (streams; reasoning split from answer)
          2. repeat guard  respond.isRepeat → ask again without history if it copied the last answer
          3. style check   (optional) model judge → up to two model fixes
      → checks.checkAnswer  a scripted tool check, one fix each (code isn't run automatically if the question had pasted text):
          1. Python        checks.pythonBlocks → python.PythonRunner (sandboxed frame → Pyodide worker)
                           crash → checks.codeFixPrompt → model rewrites → run again
          2. math          checks.findCalculations → wrong → checks.mathFixPrompt → model rewrites
      → ChatView            answer, output panels, checks, facts table (replyFacts)
  → context.updateDigest    exchanges that didn't fit → model summary → saved
```

Each step is decided by the app's code, not by the model: small models are unreliable at choosing their own next step, and a fixed script is predictable and testable.

### The answer pipeline, step by step

Small models (0.4–4B) are bad at deciding their own next step, so the model never chooses tools or steps. The app runs a **fixed script** around each answer, and the model is called only for the parts that need language. Every step is plain code you can read (`app.ts` calls them in order) and test with a fake model, and each one can be turned off in Settings.

| Step | What happens | Model calls | Code |
|---|---|---|---|
| 1. Build the request | Fit the chat into the context window: recent exchanges in full, a running summary of older ones, older exchanges that share words with the question, notes, the question and any pasted text. Too long → the question goes back to the box | 0 | `context.ts` |
| 2. Answer | Stream the answer; with Think on, the reasoning streams into its own area | 1 | `respond.ts`, `engine.ts` |
| 3. Repeat guard | If the answer copies the previous one onto a new question, ask again without the chat history | 0–1 | `respond.ts` |
| 4. Style check (off by default) | The model judges its own answer PASS/FAIL; on FAIL, up to two rewrites, each re-checked (see below) | 0–5 | `respond.ts` |
| 5. Run the code | Python blocks run in a sandbox ([details](#running-untrusted-code)). On a crash, the model gets the error and rewrites its answer **once**; the fixed code runs again. Skipped when the question included pasted text (▶ Run still works) | 0–1 | `checks.ts`, `python/` |
| 6. Check the math | Calculations written with `=` are recomputed by a calculator. If one is wrong, the model gets the right numbers and rewrites **once** | 0–1 | `checks.ts` |
| 7. Show what happened | The final answer, each block's output, corrections ("⚠ Corrected…", "code fixed"), and the first attempt if a fix replaced it | 0 | `ui/chatView.ts`, `replyFacts.ts` |
| 8. Summarize older messages | Exchanges that no longer fit are folded into the running summary for next time | 0–1 | `context.ts` |

Two loops are started by you: **Ask about this error** (on a crash, one click sends the code as it ran and the error to the model) and **▶ Run** after editing code.

**Why fixed, and why one fix each:** a fixed script is predictable and testable, and every fix is grounded in something checked by code (a real error message, a recomputed number), not the model's opinion of itself. One try keeps the wait short; whether a second try helps these models hasn't been measured yet. Every correction is shown, never silent.

## Where things are stored

| What | Where | Module |
|---|---|---|
| Settings, notes, chat (including your code edits), ↑ history, long-chat summary | `localStorage` (`computer-query.v1`) | `storage` (with versioned migrations) |
| Model weights | Cache Storage (managed by WebLLM) | `engine` |
| Python (Pyodide) | Served with the app (`dist/pyodide/`), cached by the browser | `python/*` |
| Dev-mode load timings and style-check runs | IndexedDB (`computer-query-dev`) | `dev/devDb` |

## Running untrusted code

Python from answers is written by a model, so it is treated as untrusted. It runs in a hidden `<iframe sandbox="allow-scripts">` with no origin of its own, so it can't reach this site's storage (localStorage, Cache Storage, IndexedDB) or the page. The frame's Content Security Policy, inherited by the worker it starts and by any worker started from inside it, allows scripts and network requests only to the app's own `pyodide/` folder. That boundary is enforced by the browser rather than by a list of blocked functions. The text checks in `checks.skipReason` (`open(`, `import js`, …) only explain why innocent code can't run here; they are not a security measure. `tests/e2e/checks.spec.ts` keeps the escape attempts that worked before the sandbox as a regression test. The page stops a run that takes too long by removing the frame.

## Tests

| Layer | Runs | Proves |
|---|---|---|
| Unit (`npm test`, Vitest) | Pure modules | The logic |
| Browser (`npm run test:e2e`, Playwright) | The real app with a fake model (`tests/fixtures/webllm-fake.ts`) and real Python | The app handles every kind of model response, and the UI behaves. The Python tests run twice: on the dev server and on the minified build |
| Real model | Planned (eval page) | How well the real models actually do |

## Build and deploy

`npm run build` (Vite) produces `dist/`, including Pyodide's files. `npm run docs` (TypeDoc) builds this documentation into `dist/docs/`. On every push to `main`, CI runs typecheck, lint, unit and browser tests, builds the app and docs, and deploys them to GitHub Pages.

## Scripts

| Command | What it does |
|---|---|
| `npm start` | Dev server with hot reload; opens the browser |
| `npm run dev` | Same, without opening the browser |
| `npm run build` | Type-check, then build the static site into `dist/` |
| `npm run preview` | Serve the built `dist/` locally |
| `npm run typecheck` | `tsc` over app, tests, and config |
| `npm run lint` | Code style check (ESLint); `npm run lint:fix` applies it |
| `npm run docs` | Builds the docs site into `dist/docs/`; fails if anything is undocumented |
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | Browser tests (Playwright) against a fake model; no GPU needed. The Python tests also run against the minified build (`dist-e2e/`) |
| `npm run check` | All of the above checks |

First time running e2e tests: `npx playwright install chromium`.

## File map

```
index.html, network.html, compare.html, about.html   The four pages (chat, Network, Compare, About; about.html is static, src/about.ts only loads the styles)
.github/ISSUE_TEMPLATE/feedback.yml   The GitHub form behind the Feedback link in every page's header
training/digits/train.py   Trains the Network page's digit model in PyTorch (pip install -r training/requirements.txt)
public/network/digits.json The trained weights, 100 test digits, and PyTorch's predictions for them

src/
  main.ts              Entry point: detect device, start the app
  network/
    mlp.ts             The digit network's forward pass and drawing → 28×28 preprocessing (pure, tested against PyTorch)
    page.ts            The Network page: drawing pad, layers, prediction
  compare/
    dialogue.ts        Compare page logic: each speaker's messages and sampling, turns, bicker prompts (pure)
    page.ts            The Compare page
  app.ts               Connects state, model, and UI; handles input and commands
  config.ts            Models, defaults, system prompt, slider definitions
  types.ts             Shared types

  # Pure logic: no browser APIs, fully unit-tested
  respond.ts           Reply pipeline: generate → repeat guard → style check → rewrite; the repeat and style rules
  checks.ts            Tool checks after each answer: which Python to run and the fix prompt, the calculator, checkAnswer
  context.ts           What the model sees: context window size, token-budget history, summary of older messages, recall
  conversation.ts      Builds the messages and sampling parameters sent to the model
  markdown.ts          Turns answers into blocks via marked's parser (data, never HTML); splits <think> reasoning
  attachments.ts       Large pastes: when a paste becomes an attachment, and what the model receives
  replyFacts.ts        The small label/value table under each reply (model, think, tokens, speed, context)
  commands.ts          Slash commands: parsing and autocomplete suggestions
  inputHistory.ts      ↑/↓ through previously sent messages (terminal-style)
  models.ts            Which model/precision to use for a device

  # Browser and library wrappers
  engine.ts            WebLLM: load, generate, cache (lazy-loaded, ~5 MB)
  device.ts            Reads WebGPU and navigator hardware signals
  storage.ts           localStorage save/load, plus migrations from older versions
  python/
    pythonRunner.ts    Runs Python in a worker with a time limit; turns results into CodeRun records
    sandbox.ts         The sandbox code runs in: a frame with no origin and a strict security policy, and the Pyodide worker inside it

  ui/                  The screen
    chatView.ts        Chat log: replies, live reasoning, facts table, token-probability view
    richText.ts        Renders parsed markdown as DOM nodes (text only via textContent)
    codeEditor.ts      The code editor behind Edit (CodeMirror), loaded on first use
    composer.ts        Input box: Enter to send, ↑/↓ history, slash-command menu, pasted-text chips
    settingsDialog.ts  Settings modal
    widgets.ts         Small parts: DOM helpers, copy buttons, confirm button, Think button, model menu, chips

  dev/                 Dev mode only (?dev=1)
    devView.ts         Live status strip, timing and style-check tables, the ?dev=1 switch
    loads.ts           Times each model-load phase; load records and CSV export
    styleLog.ts        Style-check records and their summary
    devDb.ts           The IndexedDB store both use

tests/
  unit/                Vitest tests for the pure modules
  e2e/                 Playwright tests for user flows
  fixtures/webllm-fake.ts   Stand-in for WebLLM, swapped in by `vite --mode e2e`

typedoc.json           API docs config (README, guide, architecture, changelog included)
docs/                  User guide, architecture, regression checklist; media/ holds the README's GIF
CHANGELOG.md           What changed and when
eslint.config.js       Code style: Allman braces, blank lines between steps (see CLAUDE.md)
eslint-rules/          Local lint rule: Allman braces for interfaces and enums
```

**Rule of thumb:** decisions go in pure modules (easy to test), side effects go in wrappers (easy to swap), and `app.ts` only wires them together.

## Style rules (optional ship's-computer voice)

**Currently off by default.** The model gets no system prompt, only the chat, and the canned reply and style check are off. To turn the style back on: Settings → **Use ship's-computer prompt**, then set the style check to "Model". The repeat guard (3) always runs.

1. **System prompt** with rules and examples (`config.ts`).
2. **Canned reply** for relationship questions ("how are you?"): the model is never called.
3. **Repeat guard** (`respond.ts`): small models sometimes copy their previous answer onto a new question (Qwen3 1.7B answered a weight-loss question with the earlier for-loop answer). If an answer is at least 90% the same as the last one (word-pair overlap) and the question changed, it is answered again without the chat history and tagged "answered again (repeat)". Short replies and a repeated question are exempt. No model call is needed to detect it.
4. **Check** each answer (`respond.ts`). By default the loaded model judges it with a one-word PASS/FAIL request (temperature 0, no thinking). It is told that quotes, word-usage examples, and code are fine, which word lists can't handle. A word-rules mode (also in `respond.ts`) is available for comparison.
5. **Fix**: on FAIL, the model rewrites the answer, up to 2 tries, each one re-checked. Code blocks are swapped for placeholders first, so a rewrite can never change code; a rewrite that drops a code block or most of the answer is discarded.
6. **Fail gracefully**: if no fix passes, or the check errors or replies with something other than PASS/FAIL, the original answer is shown with a "may not match" or "couldn't check" tag. Hovering the tag lists each step.

Rewrites get help to succeed: the word rules name the specific problem words, two before/after examples show the target style, and a second try sends back the failed rewrite (at a slightly higher temperature) so it isn't a repeat. A rewrite that loses a number from the original is discarded.

A 1–2B model is a noisy judge, so it's measured: in dev mode (`?dev=1`) every check is recorded in IndexedDB (verdicts, rewrites, timings), and ✓/✗ buttons under each reply label whether the shown answer is in style. **Settings → Dev: style checks** shows how often the check agreed with your labels, how many violations it missed, and how many false alarms it raised, and exports everything as JSONL. Each layer can be switched off in Settings to see how the raw model behaves.
