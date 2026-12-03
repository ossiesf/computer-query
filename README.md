# Computer Query

**Live preview: https://ossiesf.github.io/computer-query/**

**Supported: Chrome on macOS** (tested). Other desktop browsers with WebGPU (Edge, Safari 26+, Chrome on Windows) may work but aren't tested yet; mobile isn't supported.

A free AI assistant for learning that runs entirely in the browser. There are no servers, no accounts, and no data collection: the model runs on your own GPU through [WebLLM](https://github.com/mlc-ai/web-llm) and WebGPU, and nothing you type leaves your device. The first visit downloads the model (hundreds of MB); after that it loads from the browser's cache.

- **See how sampling works:** settings for temperature, top-p and more, with notes on what each does to the answer.
- **Pick a model** sized for your device; it falls back to a smaller one if loading fails.
- **Think mode** (Qwen3): the model's reasoning streams into its own area as it's written, then collapses when the answer starts.
- **Compare page:** two copies of the model, A with the defaults and B with your settings and instructions, answering side by side or talking to each other (with an optional, playful "bicker mode").
- **Inside a network:** draw a digit and watch a small neural network (trained in PyTorch, run in your browser) respond layer by layer. Works without a GPU.

It's a preview: small models make mistakes, and it isn't built for classroom use yet.

## Documentation

- **[User guide](docs/GUIDE.md):** every feature, how to use it, and how to turn it off.
- **[Architecture](docs/ARCHITECTURE.md):** how the code is organized and what happens when you ask a question.
- **[Changelog](CHANGELOG.md):** what changed and when.
- **[Regression checklist](docs/REGRESSION.md):** a 30-minute manual pass with the real model in Chrome on macOS, before a release.
- **[API docs](https://ossiesf.github.io/computer-query/docs/):** every module, function and type, generated from the code comments with TypeDoc (`npm run docs` builds them into `dist/docs/`).

## Quick start

Needs Node.js 20+ (`brew install node` on macOS).

```bash
bash scripts/setup.sh          # once; add --with-tests to also install the test browser
npm start                      # dev server at http://localhost:5173, opens your browser
```

Open in a current Chrome, Edge, or Safari 26+. Add `?dev=1` to the URL for dev mode (load timings, device readout); `?dev=0` turns it off.

No Docker: the site is static files, and the model runs on the visitor's GPU inside their browser, so there is no server to containerize. `npm run build` produces `dist/`, which any static host (GitHub Pages) can serve.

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

## Project layout

```
index.html, network.html, compare.html, about.html   The four pages (chat, Network, Compare, About; about.html is static, src/about.ts only loads the styles)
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
docs/                  User guide and architecture overview
CHANGELOG.md           What changed and when
eslint.config.js       Code style: Allman braces, blank lines between steps (see CLAUDE.md)
eslint-rules/          Local lint rule: Allman braces for interfaces and enums
```

**Rule of thumb:** decisions go in pure modules (easy to test), side effects go in wrappers (easy to swap), and `app.ts` only wires them together.

## How an answer is produced (orchestration)

Small models (0.4–4B) are bad at deciding their own next step, so the model never chooses tools or steps. The app runs a **fixed script** around each answer, and the model is called only for the parts that need language. Every step is plain code you can read (`app.ts` calls them in order) and test with a fake model, and each one can be turned off in Settings.

| Step | What happens | Model calls | Code |
|---|---|---|---|
| 1. Build the request | Fit the chat into the context window: recent exchanges in full, a running summary of older ones, older exchanges that share words with the question, notes, the question and any pasted text. Too long → the question goes back to the box | 0 | `context.ts` |
| 2. Answer | Stream the answer; with Think on, the reasoning streams into its own area | 1 | `respond.ts`, `engine.ts` |
| 3. Repeat guard | If the answer copies the previous one onto a new question, ask again without the chat history | 0–1 | `respond.ts` |
| 4. Style check (off by default) | The model judges its own answer PASS/FAIL; on FAIL, up to two rewrites, each re-checked (see below) | 0–5 | `respond.ts` |
| 5. Run the code | Python blocks run in a sandbox ([details](docs/ARCHITECTURE.md#running-untrusted-code)). On a crash, the model gets the error and rewrites its answer **once**; the fixed code runs again. Skipped when the question included pasted text (▶ Run still works) | 0–1 | `checks.ts`, `python/` |
| 6. Check the math | Calculations written with `=` are recomputed by a calculator. If one is wrong, the model gets the right numbers and rewrites **once** | 0–1 | `checks.ts` |
| 7. Show what happened | The final answer, each block's output, corrections ("⚠ Corrected…", "code fixed"), and the first attempt if a fix replaced it | 0 | `ui/chatView.ts`, `replyFacts.ts` |
| 8. Summarize older messages | Exchanges that no longer fit are folded into the running summary for next time | 0–1 | `context.ts` |

Two loops are started by you: **Ask about this error** (on a crash, one click sends the code as it ran and the error to the model) and **▶ Run** after editing code.

**Why fixed, and why one fix each:** a fixed script is predictable and testable, and every fix is grounded in something checked by code (a real error message, a recomputed number), not the model's opinion of itself. One try keeps the wait short; whether a second try helps these models hasn't been measured yet. Every correction is shown, never silent.

## How the style rules are enforced

**Currently off by default.** The model gets no system prompt, only the chat, and the canned reply and style check are off. To turn the style back on: Settings → **Use ship's-computer prompt**, then set the style check to "Model". The repeat guard (3) always runs.

1. **System prompt** with rules and examples (`config.ts`).
2. **Canned reply** for relationship questions ("how are you?"): the model is never called.
3. **Repeat guard** (`respond.ts`): small models sometimes copy their previous answer onto a new question (Qwen3 1.7B answered a weight-loss question with the earlier for-loop answer). If an answer is at least 90% the same as the last one (word-pair overlap) and the question changed, it is answered again without the chat history and tagged "answered again (repeat)". Short replies and a repeated question are exempt. No model call is needed to detect it.
4. **Check** each answer (`respond.ts`). By default the loaded model judges it with a one-word PASS/FAIL request (temperature 0, no thinking). It is told that quotes, word-usage examples, and code are fine, which word lists can't handle. A word-rules mode (also in `respond.ts`) is available for comparison.
5. **Fix**: on FAIL, the model rewrites the answer, up to 2 tries, each one re-checked. Code blocks are swapped for placeholders first, so a rewrite can never change code; a rewrite that drops a code block or most of the answer is discarded.
6. **Fail gracefully**: if no fix passes, or the check errors or replies with something other than PASS/FAIL, the original answer is shown with a "may not match" or "couldn't check" tag. Hovering the tag lists each step.

Rewrites get help to succeed: the word rules name the specific problem words, two before/after examples show the target style, and a second try sends back the failed rewrite (at a slightly higher temperature) so it isn't a repeat. A rewrite that loses a number from the original is discarded.

A 1–2B model is a noisy judge, so it's measured: in dev mode (`?dev=1`) every check is recorded in IndexedDB (verdicts, rewrites, timings), and ✓/✗ buttons under each reply label whether the shown answer is in style. **Settings → Dev: style checks** shows how often the check agreed with your labels, how many violations it missed, and how many false alarms it raised, and exports everything as JSONL. Each layer can be switched off in Settings to see how the raw model behaves.

## Privacy

Settings, notes, and chat live in `localStorage`; model weights in the browser's Cache Storage; dev timings in IndexedDB. Nothing is sent anywhere after the model downloads.

**Checking answers with tools:** after each answer, the app runs a short, fixed script (the app decides each step, not the model). (1) Python code blocks are run in the browser with [Pyodide](https://pyodide.org), in a sandbox (a hidden frame with no origin of its own, whose security policy allows network requests only to the app's own Pyodide files, with the Pyodide worker inside it): no network, no access to the saved chat or the site's storage, no `input()`, and a 5-second limit; output appears under each block, with a ▶ Run button to run it again. If the code crashes, the model gets the error and rewrites the answer once. (2) Calculations written in the answer (`17 × 23 = 381`) are recomputed with a small safe parser; if one is wrong, the model gets the right numbers and rewrites the answer once. Fixes are never silent: the reply says what was corrected and keeps the first attempt. Pyodide's files are served with the app (`dist/pyodide/`, about 13 MB, downloaded on first use), never from a third-party server. Both checks can be turned off in Settings → Checking answers.

**Long chats:** the model keeps nothing between questions, so each question is sent with as much of the chat as fits in the context window (16,384 tokens by default, up to 32,768; capped by the model and at 4,096 on phones and low-memory devices). Recent exchanges go in full, newest first, up to "History turns"; pasted text is only re-sent with the latest exchange. Exchanges that no longer fit are summarized by the model into a short running summary that's sent with each question, and up to two older exchanges that share words with the new question are brought back in full. A question too long to fit isn't sent; it goes back to the input box. Hover a reply's tag to see what was sent ("Context: …").

**Pasting large text:** a paste of 1,000+ characters or 15+ lines becomes a chip above the input instead of filling the box (typing never does). The model receives your query followed by each pasted text between `--- Pasted text N ---` markers. Click a chip to preview it, × or Backspace (in an empty box) to remove it. A warning appears if the paste may not fit in the model's context window.

**Clearing it:** the **Clear chat** button (header, asks once) or `/clear` deletes the chat and the sent-message (↑) history; settings and notes stay. Settings → **Reset** also clears settings and notes. `/reset` deletes everything, including downloaded models.
