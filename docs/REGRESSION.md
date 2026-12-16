---
title: Regression checklist
---

# Regression checklist (Chrome on macOS, real model)

A quick manual pass before a release, about **35 minutes**. The automated tests (`npm run check`) use a fake model, so this checklist covers what only the real model and a real GPU can show: models load, answers stream, the tools work on real output, and nothing feels broken.

**Setup**
- Chrome (latest) on the Mac, at the live site: <https://ossiesf.github.io/computer-query/?dev=1> (`?dev=1` shows load timings).
- Start clean: **Settings → Restore defaults**, then **Clear chat**. Models already downloaded are fine.
- Note the date and the latest commit on `main` (its short hash on GitHub) in the results table at the end.

Mark each step ✓ or ✗; for ✗, write what happened (a screenshot helps).

## 1. Load (8 min, more on the first download)
| # | Do | Expect |
|---|---|---|
| 1.1 | Open the page | No "browser not supported" message; Auto picks a model; the dev strip shows load phases; status ends in Ready |
| 1.2 | Pick **Qwen3 1.7B** in the model menu | It loads (downloads first if needed) and becomes Ready |
| 1.3 | Reload the page | Loads from cache in a few seconds, no re-download |
| 1.4 | Pick **Qwen3.5 2B**, ask "What is 17 × 23? One sentence." Then turn **Think** on and ask the train question from 3.1 | Loads and answers (391); with Think on, reasoning streams into its own area. With Think off, no reasoning appears, even after a long pasted question (a known WebLLM issue to watch for) |
| 1.5 | Pick **Gemma 4 E2B**, ask the same question | Loads and answers; the status mentions a 4,096-token limit if your context setting is higher. Gemma can't Think here: clicking Think switches to Qwen3 1.7B |
| 1.6 | On **Compare**, pick Gemma 4 E2B, B preset **Pirate**, ask "Why is the sky blue?" | Both answer; B's instructions apply (checks Gemma accepts a system message) |

## 2. Chat (4 min)
| # | Do | Expect |
|---|---|---|
| 2.1 | Ask "What is photosynthesis? Answer in 3 sentences." | Dots, then text streams in; Stop is inside the reply while it writes; the facts line shows model and tokens/s |
| 2.2 | Ask a follow-up: "Explain the second sentence more simply." | It uses the previous answer (remembers context) |
| 2.3 | Ask a long question, press **Stop** after a few words | Stops; partial answer kept |
| 2.4 | Ask "Make a table of 3 planets with their size and distance from the sun" | Renders as a table, not raw `|` characters |
| 2.5 | Press ↑ in the empty box | Your last question comes back |

## 3. Think (3 min)
| # | Do | Expect |
|---|---|---|
| 3.1 | Turn **Think** on (Qwen3 1.7B), ask "If a train leaves at 3:40 and the trip takes 2 h 35 min, when does it arrive?" | Reasoning streams in its own area, collapses to "Reasoning (N words)" when the answer starts; answer is 6:15 |
| 3.2 | Click the collapsed reasoning | It opens again |
| 3.3 | Turn Think off | Next answer has no reasoning area |

## 4. Python (6 min)
| # | Do | Expect |
|---|---|---|
| 4.1 | Ask "Write Python that prints the first 10 square numbers" | Code block, then **Output ✓** with the numbers (first run downloads Python, ~13 MB) |
| 4.2 | Click **Edit**, change `10` to `5`, press Cmd+Enter | Editor with colors and line numbers; output updates to 5 numbers; block marked "edited" |
| 4.3 | Edit it to break it (e.g. misspell a variable), run | "✗ Crashed" with the error; **Ask about this error** fades in and pulses |
| 4.4 | Click **Ask about this error** | A question with "My code and error" attached is sent; the answer explains the bug; code in that answer runs automatically |
| 4.5 | Reload the page | The edit and its last output are still there; **Reset** brings back the original code |
| 4.6 | Paste a long text (40+ lines, e.g. a README) and ask "Write Python that counts the lines in this" | The paste becomes a chip; code in the answer is **not** run automatically ("your question included pasted text…"); ▶ Run works |
| 4.7 | Ask "Write Python that downloads https://example.com" | The code is not run, with a reason (needs the internet), or it fails with "Network access is turned off"; nothing hangs |

## 5. Math check (2 min)
| # | Do | Expect |
|---|---|---|
| 5.1 | Ask "What is 17 × 23? Show the calculation." | Facts show "✓ Math checked" (or "⚠ Corrected…" if the model got it wrong) |

## 6. Long chat (3 min)
| # | Do | Expect |
|---|---|---|
| 6.1 | Settings → Context window **2,048**; ask 6–8 questions with longer answers | Status mentions "Older messages summarized"; answers keep working; facts → Context shows a summary was sent |
| 6.2 | Restore defaults | Context window back to 16,384 |

## 7. Settings and data (3 min)
| # | Do | Expect |
|---|---|---|
| 7.1 | Temperature to 1.6 | Warning appears under the slider; an answer at 1.6 gets noticeably worse |
| 7.2 | **Restore defaults** (click twice) | Temperature 0.3; notes and chat kept |
| 7.3 | `/remember I'm studying biology`, then ask "What should I review first?" | The answer uses the note |
| 7.4 | **Clear chat** (click twice) | Chat and ↑ history gone; notes kept |

## 8. Look and feel (1 min)
| # | Do | Expect |
|---|---|---|
| 8.1 | Scroll up during a long answer | The page doesn't jump back down while you read |
| 8.2 | Resize the window narrow and wide | Nothing overlaps or cuts off |

## 9. Compare page (4 min)
| # | Do | Expect |
|---|---|---|
| 9.1 | Click **Compare** in the chat's header | Model menu shows "Same as chat: …"; status Ready |
| 9.1b | Pick another model in Compare's menu, then go back to the chat | Compare loads it; the chat still has its own model |
| 9.2 | B: preset **Pirate**, temperature 1.0; ask both "Why is the sky blue?" | A answers plainly, then B as a pirate; each column shows the temperature it used |
| 9.3 | Conversation, topic "Are cats better pets than dogs?", 4 turns, Start | Four alternating turns, each replying to the last; Stop works mid-turn |
| 9.4 | Turn on **Bicker mode**, same topic, Start | Ada and Bix disagree playfully, no insults. Note whether they actually disagree or drift into agreeing (small models often do) |

## 10. Network page (2 min)
| # | Do | Expect |
|---|---|---|
| 10.1 | Click **Network** in the chat's header | Page loads; buttons become active |
| 10.2 | Draw a 7, then a 3 (Clear between) | Lines and neurons light up as you draw, a pulse runs left to right when you lift the pen; the prediction is right most of the time |
| 10.2b | Click a layer-1 neuron, then an output neuron | A 28×28 weight picture; then highlighted incoming lines and a list of contributions |
| 10.3 | **Try a test digit** a few times | Mostly right; "what the network sees" shows the 28×28 version |

## Results
| Date | Commit | Model(s) | Passed | Failed (step: what happened) |
|---|---|---|---|---|
| | | | | |
