---
title: User guide
---

# Computer Query: user guide

Computer Query is a free AI assistant for learning that runs entirely in your browser. The AI model downloads once and then runs on your own computer's graphics chip (GPU). Nothing you type is sent anywhere.

**Live preview:** <https://ossie.dev/computer-query/>

---

## Getting started

**What you need:** **Chrome on a Mac** is the tested setup. Other desktop browsers with WebGPU (Edge, Safari 26 or later, Chrome on Windows) may work but aren't tested yet; phones and tablets aren't supported. If your browser can't run it, the page shows a message instead of the app, saying why (no WebGPU, no usable graphics chip, or a browser too old to run the app) and what to use instead. Older Safari versions are named, with the version to update to.

**The first visit** downloads a model (about 0.4–3.9 GB depending on the model; the status line shows progress). After that it loads from your browser's storage in a few seconds, and works without the internet.

**Which model:** "Auto" picks one for your device (shown in the menu at the top). You can choose another from the same menu:

| Model | Download | Notes |
|---|---|---|
| Qwen3.5 4B | ~3.9 GB | Newest Qwen (2026); can Think. New in the browser: not fully tested yet |
| Qwen3 4B | ~3.4 GB | Strong; slower; can Think |
| Gemma 4 E2B | ~3.4 GB | Google's small model (2026). Can't Think here, and holds a shorter chat (4,096 tokens) |
| Qwen3.5 2B | ~2.2 GB | Newest Qwen, smaller; can Think. Not fully tested yet |
| Qwen3 1.7B | ~2.0 GB | Good balance; can Think |
| Qwen2.5 1.5B | ~1.6 GB | Auto's usual pick on a desktop |
| Llama 3.2 1B | ~0.9 GB | Smaller, faster |
| SmolLM2 360M | ~0.4 GB | Tiny; for weak devices |

If a model fails to load, Auto tries the next smaller one.

---

## Asking questions

- Type in the box and press **Enter** (or **Send**). **Shift+Enter** adds a new line.
- **↑ / ↓** in the box steps through what you've sent before, like a terminal.
- While a reply is being written, three dots show until the first words appear, and a **Stop** button sits inside the reply. Stopping keeps what was written so far.
- If a question couldn't be answered (no model yet, or an error), it shows **↻ Ask again**.

### Pasting large text

Paste something long (1,000+ characters or 15+ lines) and it becomes a **chip** above the box instead of filling it. Type your question and send: the model gets your question followed by the pasted text. Click a chip to preview it; **×** (or Backspace in an empty box) removes it. Typing, however long, never turns into a chip. If the paste may be too long for the model's memory, the chip shows a warning.

---

## Reading answers

- **Formatting:** answers show headings, lists, tables, bold and italic, and code boxes with a **copy** button. Links open in a new tab. The copy button under an answer copies the whole answer.
- **Facts under each reply:** a one-line summary (model, speed, and anything worth knowing, like "code fixed"). Click it for the full table: model, Think, prompt and answer tokens, speed, time to the first word, the code and math checks, and what was sent ("Context").

### Think (Qwen3 and Qwen3.5 models)

The **Think** button under the input makes the model reason before answering. The reasoning streams into its own area above the answer as it's written, then collapses to "Reasoning (N words)"; click it to read it again. Thinking makes answers better on hard questions and slower on all of them. With Think on, the app uses each model's recommended sampling for reasoning unless you've changed those sliders yourself: temperature 0.6 and top-p 0.95 for Qwen3; temperature 1.0, top-p 0.95 and presence penalty 1.5 for Qwen3.5 (the penalty discourages the reasoning from repeating itself). Small models can still overthink a simple "hi"; press Stop if the reasoning runs on. Think is disabled while a model loads. Clicking Think with a model that can't reason switches to Qwen3 1.7B.

---

## Checking answers with tools

Small models make confident mistakes, especially in arithmetic and code. Two checks catch some of them. Both are on by default; turn them off in **Settings → Checking answers**.

**Running Python.** Python code in an answer is run right in your browser, and its output appears under the code ("Output ✓ ran in 0.1 s"). Press **▶ Run** to run it again. If the code crashes, the model is shown the error and rewrites its answer once; the reply says so, and **Show first attempt** shows the broken version and the error. Code runs in a sandbox: it can't reach the internet, can't see your chat or anything else this site has saved, can't ask for keyboard input, and is stopped after 5 seconds. The browser itself enforces this, so it holds even for code written to get around it. Code that needs files, the internet, keyboard input, or packages like numpy isn't run, and says why. The first run downloads Python (about 13 MB, once). Code blocks in one answer run in order in one Python session, so a later block can use what an earlier one defined; its output then says "after the Python block above".

**Pasted text and code.** If your question included pasted text, code in the answer isn't run automatically: pasted text (a web page, a document) can contain instructions aimed at the model, so you decide. The output says so; press **▶ Run** if you trust it. Questions sent with **Ask about this error** still run automatically, since that's your own code.

**Editing code.** Press **Edit** on any code block to change it in a code editor (Python is colored as you type; Tab indents; Ctrl/Cmd+Z undoes). **▶ Run** or **Ctrl/Cmd+Enter** runs your version, **Done** or **Escape** keeps it, and **Reset** brings back the model's code. Edited blocks are marked "edited", copy copies your version, and your edits and their latest output are saved with the chat. The model doesn't see your edits unless you send them: use **Ask about this error** after a crash, or paste the code into your next question. The editor downloads the first time you use it (about 130 KB).

**Asking about an error.** When code crashes or runs too long, its output panel has **Ask about this error**. One click sends the model "My code crashed. What's wrong, and how do I fix it?" with the code exactly as it ran (your edits included), what it printed, and the error attached.

**Checking math.** Calculations written in an answer (like `17 × 23 = 381`) are recomputed with a calculator. If one is wrong, the model gets the right numbers and rewrites its answer once, and the reply shows the correction ("⚠ Corrected: 17 × 23 is 391, not 381"). Correct math gets "✓ Math checked". It only checks calculations written out with an `=`; it can't check reasoning or numbers stated in words.

---

## Long chats

The model has no memory of its own: each question is sent with as much of the chat as fits in its **context window** (16,384 tokens by default; Settings lets you choose 2,048 to 32,768, capped by the model and at 4,096 on low-memory devices). Bigger windows remember more but use more GPU memory and make each answer start later.

- Recent exchanges are sent in full (up to **History turns**, 20 by default). Pasted text is only re-sent with the latest question.
- When older exchanges no longer fit, the model writes a short **summary** of them, sent with each question (Settings → Long chats → Summarize older messages).
- Older exchanges that share words with your new question are **brought back** in full (up to two).
- A question too long to fit isn't sent; it goes back to the box with a note.

---

## Settings

Open **Settings** (top right). **Restore defaults** (top of Settings, asks once) puts every setting back to how it started, including the model menu (Auto); your notes, chat and downloaded models are kept. Handy after experimenting with sampling: past a temperature of about 1.2 small models write nonsense, and the slider shows a warning there.

| Section | What's there |
|---|---|
| Model | Model, precision (q4f16 is faster; q4f32 for GPUs without shader-f16), context window, auto-load on open, delete a downloaded model |
| Sampling | Temperature, top-p, max tokens, frequency and presence penalties, history turns, seed. Each has a note on what it does to answers; changing them is a good way to learn how sampling works |
| Learning view | Show reasoning, token probabilities (shades each word by how sure the model was), stats, and the exact request sent |
| Style enforcement | The optional "ship's computer" voice checks (off by default) |
| System prompt | Instructions sent before every chat (empty by default). "Use ship's-computer prompt" fills in the impersonal style |
| Checking answers | Run Python; check math |
| Long chats | Summarize older messages; bring back relevant older messages |
| Notes (memory) | Notes sent with every question (see /remember) |
| Data | Export, import, clear chat, reset |

---

## Commands

Type `/` in the box to see them.

| Command | What it does |
|---|---|
| `/remember <text>` | Saves a note that's sent with every question ("I'm studying 8th-grade biology") |
| `/forget <number>` | Deletes a note |
| `/notes` | Lists your notes |
| `/clear` | Clears the chat and sent-message history (notes and settings kept) |
| `/help` | Lists commands |
| `/reset` | Deletes everything, including downloaded models (asks you to type it twice) |

---

## Your data and privacy

Everything stays in your browser on this computer:

- **Chat, notes, settings, ↑ history, the long-chat summary:** the browser's local storage.
- **Downloaded models and Python:** the browser's cache storage.
- **Dev-mode records** (only with `?dev=1`): the browser's IndexedDB.

Nothing you type is sent to a server, and there are no accounts. The site's host (Cloudflare) counts page visits anonymously: no cookies, no IP addresses stored, and the app's own code sends nothing. Code run from answers runs in a sandbox with no network access and no access to your saved data.

**Removing it:** **Clear chat** (top right, asks once) deletes the chat, sent-message history and summary. **Settings → Reset** also clears settings and notes. `/reset` deletes everything, including downloaded models. Clearing your browser's site data for this page does the same.

---

## Troubleshooting

| Problem | Try |
|---|---|
| "This browser doesn't support WebGPU" or "couldn't start Computer Query" | Use recent Chrome or Edge, or Safari 26 or later (macOS 26 / iOS 26). In Chrome, check that `chrome://gpu` shows WebGPU as hardware accelerated |
| "couldn't find a graphics chip it can use" | The browser has WebGPU but can't use this computer's GPU: try another browser, update the graphics drivers, or turn off Lockdown Mode (Safari) |
| Load fails or the tab crashes | Pick a smaller model, or lower the context window in Settings |
| Long pause before the first word | Normal for long chats and with Think on; turn Think off for quick questions, or use Clear chat |
| Code says "Not run: Python didn't load" | Reload the page. Running the app yourself? Run `npm install` (Python comes with the app's packages) |
| An answer repeats the previous one | The app detects this and asks again without the chat history ("asked again" in the facts) |
| Answers are wrong | Small models make mistakes; the checks catch some arithmetic and code errors, not facts. Verify important facts |

---

## Compare: two models, side by side or talking

**Compare** (top of the chat) opens a page with two copies of the model the chat uses. **A** always uses the default settings; **B** uses settings you choose on that page: instructions (a system prompt, or a preset like "Explain like I'm 10", "Terse", "Socratic tutor", "Pirate"), temperature, top-p, max tokens and Think. B's settings are saved separately from the chat's; **Reset B to defaults** puts them back.

- **Side by side:** ask one question; A answers, then B, in two columns with the settings each used. The quickest way to see what a setting does: try the same question with B at temperature 0, then 1.2.
- **Conversation:** give a topic and a number of turns (2–10); A and B take turns, each replying to the other. **Stop** ends it early.
- **Bicker mode** (Conversation only, off by default): they become Ada and Bix, two stubborn, playful characters who disagree with each other. They're told to argue about the topic, never insult anyone. Small models often end up agreeing anyway.

The **Model** menu at the top shows which model is loaded. It starts on the chat's model ("Same as chat: …"); picking another loads it for this page only, so the chat keeps its own choice. Each answer's facts name the model too. Both speakers use the same model, so answers come one after the other.

---

## Inside a network

**Network** (top of the chat) opens a page where you draw a digit (0–9) and watch a small neural network read it, drawn left to right:
- **Input:** your drawing cropped, shrunk to 28×28 pixels and centered, the way its training images were. Each pixel is one input.
- **Layer 1 and Layer 2** (32 and 16 neurons) and the **Output** (one neuron per digit, with its probability). A neuron lights up by how strongly it responds; a dashed one stayed off.
- **The lines are the weights**, the numbers the network learned. Teal lines have positive weights (they push the next neuron on), coral lines negative (they push it off). A line glows when it's carrying signal right now. When you lift the pen, a pulse travels through the layers.
- **Click any neuron to see its weights.** For a layer-1 neuron, its 784 weights are drawn as a 28×28 picture of what it looks for; for later layers, its incoming lines are highlighted and its biggest contributions are listed (weight × value), with its bias.
- **What are weights?** next to the pad explains weights, biases and training in a few lines.

**Try a test digit** draws a real handwritten digit from the MNIST test set. The network was trained on MNIST's 60,000 handwritten digits (about 96% correct on its test set) and has about 26,000 weights, tiny next to a language model, which is why every neuron fits on screen. It runs on your computer's processor, so this page works in any browser, even one that can't run the chat.

---

## Feedback, About and contact

**Feedback** (top of every page) opens a short form on GitHub in a new tab, where you can say what works, what broke, or what's confusing. It needs a free GitHub account, and anyone can read what's posted there, so leave out private details. No account? Use the email address on the About page.

**About** (top of every page) says what the app is, who made it, and how to get in touch: LinkedIn, GitHub, email, or **Report a problem** (GitHub Issues) for bugs and suggestions. There's no contact form, so nothing is sent from the page itself.

---

## For developers: dev mode

Add `?dev=1` to the address. A strip at the top shows the GPU, live model-load timing by phase, and totals; click it for the table of recorded loads (exportable as CSV) and style-check results with ✓/✗ labels. `?dev=0` turns it off. See [the architecture overview](ARCHITECTURE.md) for how the code is organized.
