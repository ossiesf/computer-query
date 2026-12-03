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
