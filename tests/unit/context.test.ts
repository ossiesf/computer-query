import { describe, expect, it } from "vitest";
import { estimateTokens } from "../../src/attachments";
import { DEFAULT_SETTINGS } from "../../src/config";
import {
  DIGEST_HEADING, MAX_TO_SUMMARIZE, SMALL_DEVICE_CONTEXT, cleanDigest, describeContext, effectiveContext, packContext,
  rankByOverlap, summaryRequest, toExchanges, toSummarize, updateDigest, type PackInput, type PackResult,
} from "../../src/context";
import { migrateSettings } from "../../src/storage";
import type { ChatEntry, DeviceInfo } from "../../src/types";

const desktop: DeviceInfo = { webgpu: true, f16: true, maxBufferMB: 4096, fallback: false, gpu: "test", ramGB: 8, cores: 8, mobile: false };
const qwen = { name: "Qwen3 1.7B", maxContext: 32768 };

/** A chat of `n` exchanges; each question/answer is about `words` words long. */
function chat(n: number, words = 20): ChatEntry[]
{
  return Array.from({ length: n }, (_, i): ChatEntry[] => [
    { role: "user", content: `question ${i} ` + "filler ".repeat(words) },
    { role: "assistant", content: `answer ${i} ` + "filler ".repeat(words) },
  ]).flat();
}

function pack(overrides: Partial<PackInput>): PackResult
{
  const outcome = packContext({
    system: "",
    history: [],
    question: "next question",
    contextTokens: 16384,
    answerTokens: 512,
    maxTurns: 20,
    recall: false,
    ...overrides,
  });

  if (!outcome.ok) throw new Error("expected the question to fit");

  return outcome.result;
}

describe("effectiveContext", () =>
{
  it("uses the setting when the model and device allow it", () =>
  {
    expect(effectiveContext(16384, qwen, desktop)).toEqual({ tokens: 16384 });
    expect(effectiveContext(32768, qwen, desktop)).toEqual({ tokens: 32768 });
  });

  it("caps at what the model was trained for", () =>
  {
    expect(effectiveContext(16384, { name: "SmolLM2 360M", maxContext: 8192 }, desktop)).toMatchObject({ tokens: 8192, reason: expect.stringContaining("8,192") });
  });

  it("keeps phones, software GPUs and low-memory devices small", () =>
  {
    for (const device of [{ ...desktop, mobile: true }, { ...desktop, fallback: true }, { ...desktop, ramGB: 4 }])
    {
      expect(effectiveContext(16384, qwen, device)).toMatchObject({ tokens: SMALL_DEVICE_CONTEXT });
    }

    expect(effectiveContext(2048, qwen, { ...desktop, mobile: true })).toEqual({ tokens: 2048 });
  });
});

describe("packContext: budget", () =>
{
  it("sends everything when it fits, oldest first, then the question", () =>
  {
    const result = pack({ history: chat(3), system: "Be brief." });

    expect(result.recent).toEqual([0, 1, 2]);
    expect(result.dropped).toEqual([]);
    expect(result.messages.map((m) => m.role)).toEqual(["system", "user", "assistant", "user", "assistant", "user", "assistant", "user"]);
    expect(result.messages.at(-1)!.content).toBe("next question");
  });

  it("keeps the newest exchanges that fit and drops the oldest", () =>
  {
    // ~1,200 tokens per exchange; a 4k window holds only the last couple.
    const result = pack({ history: chat(10, 300), contextTokens: 4096 });

    expect(result.recent.length).toBeGreaterThan(0);
    expect(result.recent.at(-1)).toBe(9);
    expect(result.dropped).toEqual(Array.from({ length: 10 - result.recent.length }, (_, i) => i));
    expect(result.estimatedTokens).toBeLessThanOrEqual(4096 - 512);
  });

  it("never sends more than History turns", () =>
  {
    expect(pack({ history: chat(30), maxTurns: 5 }).recent).toEqual([25, 26, 27, 28, 29]);
    expect(pack({ history: chat(3), maxTurns: 0 }).recent).toEqual([]);
  });

  it("re-sends pasted text in full only for the latest exchange", () =>
  {
    const paste = { name: "Pasted text 1", text: "DATA ".repeat(400) };
    const history: ChatEntry[] = [
      { role: "user", content: "old", attachments: [paste] },
      { role: "assistant", content: "ok" },
      { role: "user", content: "new", attachments: [paste] },
      { role: "assistant", content: "ok" },
    ];
    const [oldQ, , newQ] = pack({ history }).messages;

    expect(oldQ.content).toContain("[2,000 characters, sent with this question earlier; not repeated]");
    expect(oldQ.content).not.toContain("DATA DATA");
    expect(newQ.content).toContain("DATA DATA");
  });

  it("refuses a question that can't fit, with the numbers", () =>
  {
    const outcome = packContext({
      system: "", history: [], question: "x".repeat(20000), contextTokens: 4096, answerTokens: 512, maxTurns: 20, recall: false,
    });

    expect(outcome).toEqual({ ok: false, neededTokens: estimateTokens("x".repeat(20000)) + 6, availableTokens: 4096 - 512 - 410 });
  });

  it("puts the summary of earlier exchanges in the system message", () =>
  {
    const result = pack({ system: "Be brief.", digest: "The user is learning Keras." });

    expect(result.messages[0]).toEqual({ role: "system", content: `Be brief.\n\n${DIGEST_HEADING}\nThe user is learning Keras.` });
    expect(result.digestSent).toBe(true);
    expect(pack({ digest: "Only a summary." }).messages[0].content).toBe(`${DIGEST_HEADING}\nOnly a summary.`);
  });

  it("skips unanswered questions and notes", () =>
  {
    const history: ChatEntry[] = [
      { role: "user", content: "lost", unanswered: true },
      { role: "note", content: "Model loaded." },
      { role: "user", content: "q" },
      { role: "assistant", content: "a" },
    ];

    expect(toExchanges(history).map((e) => e.user.content)).toEqual(["q"]);
  });
});

describe("packContext: recall", () =>
{
  // Exchange 0 is about MNIST; the rest are long and unrelated, so 0 falls out of the window.
  const history: ChatEntry[] = [
    { role: "user", content: "How do I load the MNIST digits dataset in Keras?" },
    { role: "assistant", content: "Use keras.datasets.mnist.load_data() to get the MNIST digits." },
    ...chat(12, 1500).slice(2),
  ];

  it("brings back an older exchange that shares words with the question", () =>
  {
    const result = pack({ history, contextTokens: 8192, recall: true, question: "Now normalize the MNIST digits for Keras" });

    expect(result.dropped).toContain(0);
    expect(result.recalled).toEqual([0]);
    expect(result.messages[0].content).toContain("load the MNIST digits dataset");
  });

  it("brings back nothing for an unrelated question, or when turned off", () =>
  {
    expect(pack({ history, contextTokens: 8192, recall: true, question: "What is the capital of France?" }).recalled).toEqual([]);
    expect(pack({ history, contextTokens: 8192, recall: false, question: "Now normalize the MNIST digits for Keras" }).recalled).toEqual([]);
  });

  it("needs at least two shared meaningful words", () =>
  {
    const exchanges = toExchanges(history);

    expect(rankByOverlap(exchanges, "Tell me about the dataset")).toEqual([]); // one shared word
    expect(rankByOverlap(exchanges, "mnist digits")[0].index).toBe(0);
  });
});

describe("summary", () =>
{
  it("summarizes dropped exchanges that aren't summarized yet, oldest first, a few at a time", () =>
  {
    const history = chat(20);

    (history[0] as Extract<ChatEntry, { role: "user" }>).summarized = true;

    const picked = toSummarize(history, Array.from({ length: 15 }, (_, i) => i));

    expect(picked.map((e) => e.index)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(picked).toHaveLength(MAX_TO_SUMMARIZE);
  });

  it("folds dropped exchanges into a cleaned summary, and skips the model when nothing is new", async () =>
  {
    const history = chat(4);
    const seen: string[] = [];
    const update = await updateDigest(history, [0, 1], "Earlier.", async (messages) =>
    {
      seen.push(messages.at(-1)!.content);

      return "Summary: The user asked questions 0 and 1.";
    });

    expect(update?.digest).toBe("The user asked questions 0 and 1.");
    expect(update?.exchanges.map((e) => e.index)).toEqual([0, 1]);
    expect(seen[0]).toContain("Current summary:\nEarlier.");
    expect(await updateDigest(history, [], "Earlier.", async () => "unused")).toBeNull();
    await expect(updateDigest(history, [0], undefined, async () => "  ")).rejects.toThrow("empty summary");
  });

  it("asks the model to update the previous summary with the new exchanges", () =>
  {
    const exchanges = toExchanges([
      { role: "user", content: "Load MNIST", attachments: [{ name: "Pasted text 1", text: "x".repeat(5000) }] },
      { role: "assistant", content: "Use load_data()." },
    ]);
    const [system, user] = summaryRequest("The user is learning Keras.", exchanges);

    expect(system.role).toBe("system");
    expect(user.content).toContain("Current summary:\nThe user is learning Keras.");
    expect(user.content).toContain("User: Load MNIST");
    expect(user.content).toContain("not repeated]"); // pasted text isn't sent to the summary
    expect(user.content).toContain("Assistant: Use load_data().");
    expect(user.content.endsWith("Updated summary:")).toBe(true);
  });

  it("cleans the model's summary", () =>
  {
    expect(cleanDigest("  Updated summary: The user is learning Keras.  ")).toBe("The user is learning Keras.");
    expect(cleanDigest("x".repeat(5000))).toHaveLength(2000);
  });
});

describe("describeContext", () =>
{
  it("says what was sent", () =>
  {
    const result = pack({ history: chat(3), digest: "s" });

    result.recalled = [0];
    expect(describeContext(result, 16384)).toMatch(/^Context: 3 recent exchanges · summary of earlier ones · 1 older one recalled · ~\d+ of 16.4k tokens$/);
  });
});

describe("settings v3", () =>
{
  it("moves the old defaults (4,096 tokens, 8 turns) to 16k and 20, and keeps chosen values", () =>
  {
    expect(migrateSettings({ contextWindow: 4096, historyTurns: 8, settingsVersion: 2 })).toMatchObject({ contextWindow: 16384, historyTurns: 20, settingsVersion: 3 });
    expect(migrateSettings({ contextWindow: 8192, historyTurns: 3, settingsVersion: 2 })).toMatchObject({ contextWindow: 8192, historyTurns: 3 });
    expect(migrateSettings({ contextWindow: 1024, settingsVersion: 2 })).toMatchObject({ contextWindow: 2048 });
    expect(migrateSettings({ contextWindow: 4096, settingsVersion: 3 })).toMatchObject({ contextWindow: 4096 });
  });

  it("turns the summary and recall on by default", () =>
  {
    expect(migrateSettings({})).toMatchObject({ summarizeOlder: true, recallOlder: true });
    expect(DEFAULT_SETTINGS.contextWindow).toBe(16384);
  });
});
