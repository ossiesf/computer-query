import { describe, expect, it } from "vitest";
import {
  cleanCompareSettings, COMPARE_DEFAULTS, nextSpeaker, paramsFor, questionMessages, SPEAKER_DEFAULTS, turnMessages, type Turn,
} from "../../src/compare/dialogue";
import { familyByKey } from "../../src/models";

describe("speakers' requests", () =>
{
  it("A uses the chat's defaults and B starts identical, so your first change is the only difference", () =>
  {
    expect(paramsFor(SPEAKER_DEFAULTS)).toMatchObject({ temperature: 0.3, top_p: 0.9 });
    expect(COMPARE_DEFAULTS.b).toEqual(SPEAKER_DEFAULTS);
  });

  it("uses Qwen's thinking sampling with Think on, unless temperature or top-p were changed", () =>
  {
    expect(paramsFor({ ...SPEAKER_DEFAULTS, thinking: true })).toMatchObject({ temperature: 0.6, top_p: 0.95 });
    expect(paramsFor({ ...SPEAKER_DEFAULTS, thinking: true }, familyByKey("qwen35_4b"))).toMatchObject({ temperature: 1.0, top_p: 0.95, presence_penalty: 1.5 });
    expect(paramsFor({ ...SPEAKER_DEFAULTS, thinking: true, temperature: 1.2 })).toMatchObject({ temperature: 1.2, top_p: 0.9 });
  });

  it("side by side sends the system prompt only when there is one", () =>
  {
    expect(questionMessages(SPEAKER_DEFAULTS, "Why is the sky blue?")).toEqual([{ role: "user", content: "Why is the sky blue?" }]);
    expect(questionMessages({ ...SPEAKER_DEFAULTS, systemPrompt: "Be terse." }, "Q")).toEqual([
      { role: "system", content: "Be terse." },
      { role: "user", content: "Q" },
    ]);
  });
});

describe("conversations", () =>
{
  const transcript: Turn[] = [{ speaker: "A", text: "Cats are best." }, { speaker: "B", text: "Dogs are." }];

  it("A starts and then they alternate", () =>
  {
    expect(nextSpeaker([])).toBe("A");
    expect(nextSpeaker(transcript.slice(0, 1))).toBe("B");
    expect(nextSpeaker(transcript)).toBe("A");
  });

  it("each speaker sees its own lines as its replies and the other's as messages to it, alternating from a user message", () =>
  {
    const forA = turnMessages("A", SPEAKER_DEFAULTS, "pets", transcript, false);
    const forB = turnMessages("B", SPEAKER_DEFAULTS, "pets", transcript.slice(0, 1), false);

    expect(forA.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(forA[1].content).toBe("Start the conversation about: pets");
    expect(forA.slice(2).map((m) => m.content)).toEqual(["Cats are best.", "Dogs are."]);
    expect(forB.map((m) => m.role)).toEqual(["system", "user"]);
    expect(forB[1].content).toBe("Cats are best.");
  });

  it("bicker mode gives characters and rules against insults; B's own prompt still applies", () =>
  {
    const system = turnMessages("B", { ...SPEAKER_DEFAULTS, systemPrompt: "Talk like a pirate." }, "pets", transcript.slice(0, 1), true)[0].content;

    expect(system).toContain("You are Bix, debating Ada about: pets");
    expect(system).toContain("Disagree with Ada's last point");
    expect(system).toContain("no insults, no profanity");
    expect(system.endsWith("Talk like a pirate.")).toBe(true);
    expect(turnMessages("A", SPEAKER_DEFAULTS, "pets", [], false)[0].content).not.toContain("Disagree");
  });
});

describe("cleanCompareSettings", () =>
{
  it("fills in defaults, clamps out-of-range values, and drops nonsense", () =>
  {
    expect(cleanCompareSettings(undefined)).toEqual(COMPARE_DEFAULTS);
    expect(cleanCompareSettings({ model: "qwen3_17b" }).model).toBe("qwen3_17b");
    expect(cleanCompareSettings({ model: "gpt-9" }).model).toBe("chat");
    expect(cleanCompareSettings({ b: { temperature: 9, systemPrompt: 5, thinking: "yes" }, turns: 50, bicker: true })).toEqual({
      ...COMPARE_DEFAULTS,
      b: { ...SPEAKER_DEFAULTS, temperature: 2 },
      turns: 10,
      bicker: true,
    });
  });
});
