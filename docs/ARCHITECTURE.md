---
title: Architecture
---

# Architecture

How Computer Query is put together, and what happens when you ask a question. The rules for changing the code are in `CLAUDE.md`; every module, function and type is documented in the API pages of this site.

## Layers

| Layer | Modules | Rule |
|---|---|---|
| **Pure logic** | `respond`, `checks`, `context`, `conversation`, `markdown`, `attachments`, `replyFacts`, `commands`, `models`, `inputHistory`, `dev/loads` (timer), `dev/styleLog` (summaries) | No DOM, no browser APIs. All decisions live here, and all of it is unit-tested |
| **Wrappers** | `engine` (WebLLM), `device`, `storage`, `dev/devDb`, `python/pythonRunner`, `python/pythonWorker` | Thin; side effects only |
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
      → checks.checkAnswer  a scripted tool check, one fix each:
          1. Python        checks.pythonBlocks → python.PythonRunner (Pyodide worker)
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

## Tests

| Layer | Runs | Proves |
|---|---|---|
| Unit (`npm test`, Vitest) | Pure modules | The logic |
| Browser (`npm run test:e2e`, Playwright) | The real app with a fake model (`tests/fixtures/webllm-fake.ts`) and real Python | The app handles every kind of model response, and the UI behaves |
| Real model | Planned (eval page) | How well the real models actually do |

## Build and deploy

`npm run build` (Vite) produces `dist/`, including Pyodide's files. `npm run docs` (TypeDoc) builds this documentation into `dist/docs/`. On every push to `main`, CI runs typecheck, lint, unit and browser tests, builds the app and docs, and deploys them to GitHub Pages.
