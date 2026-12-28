# Computer Query

A free AI assistant for learning that runs entirely in your browser. The model runs on your own GPU, so there's no server, no account, and nothing you type leaves your device.

**[Try it live](https://ossie.dev/computer-query/)**: desktop Chrome on macOS (tested). Other desktop browsers with WebGPU may work; mobile isn't supported.

![Drawing a digit on the Network page: the signal flows through two layers of neurons to a prediction](docs/media/network.gif)

## What it does

- **Chat** with a small open model (Qwen3.5, Qwen3, Gemma 4, Llama 3.2, SmolLM2), picked to fit your device. **Think** mode shows Qwen's reasoning as it's written.
- **Checks its own answers:** Python in an answer runs right in the page, and written math is recalculated. If either fails, the model gets one chance to fix it, and the fix is always shown.
- **Compare:** the same model with two different settings, side by side or talking to each other.
- **Inside a network:** draw a digit and watch a small neural network, trained in PyTorch, read it layer by layer.
- **Settings that teach:** temperature, top-p and the rest, each with a note on what it does to the answer.

## Privacy

- **Your chats never leave your device.** The model downloads once (from Hugging Face, via [WebLLM](https://github.com/mlc-ai/web-llm)) and is cached by the browser. After that, nothing you type is sent anywhere: no backend, no accounts, no logging.
- **We count visits, not people.** The site's host (Cloudflare) counts page visits with its cookie-free Web Analytics. No tracking cookies, no IP addresses stored, and the app's own code sends nothing.
- **Your data stays in your browser** (local storage), and **Clear chat** or `/reset` deletes it.
- **Code written by the model is locked down.** It runs in a sandboxed frame whose security policy blocks all network access and keeps it away from the page and your saved chat. The browser enforces this, and a test that tries to break out runs on every push.

## How it works

Small models are unreliable at choosing their own next step, so the model never decides what happens. Plain, tested code runs the same steps around every answer:

1. **Fit the chat** into the model's context window: recent messages in full, older ones summarized.
2. **Stream the answer** from the model on your GPU (WebLLM + WebGPU).
3. **Run the code** in a sandbox ([Pyodide](https://pyodide.org)). On a crash, the model sees the real error and fixes its answer once.
4. **Recheck the math** with a calculator. If a result is wrong, the model gets the right number and fixes it once.
5. **Show what happened:** the answer, each code block's output, and anything that was corrected.

Each step can be turned off in Settings to see what the raw model does.

**Built with:** TypeScript, Vite, WebLLM, Pyodide, CodeMirror; PyTorch for the digit network.
**Tested with:** Vitest unit tests and Playwright browser tests against a stand-in model, run on every push in CI, which also deploys the site.

## Run it locally

Needs Node.js 20+.

```bash
bash scripts/setup.sh   # once
npm start               # http://localhost:5173
npm run check           # every check: types, lint, docs, unit and browser tests
```

## More

- [User guide](docs/GUIDE.md): every feature and setting
- [Architecture](docs/ARCHITECTURE.md): how the code is organized, scripts, file map
- [API docs](https://ossie.dev/computer-query/docs/) · [Changelog](CHANGELOG.md)

Made by Ossie Finnegan ([about and contact](https://ossie.dev/computer-query/about.html)). MIT license.
