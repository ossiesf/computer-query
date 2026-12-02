import { describe, expect, it } from "vitest";
import {
  ATTACH_MIN_CHARS, ATTACH_MIN_LINES, cleanAttachments, describeSize, hasPastedText, messageForModel, shouldAttach, tooLongForContext,
} from "../../src/attachments";
import { DEFAULT_SETTINGS } from "../../src/config";
import { buildMessages } from "../../src/conversation";
import { parseState } from "../../src/storage";

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");

describe("shouldAttach", () =>
{
  it("attaches a long paste or one with many lines, not a short one", () =>
  {
    expect(shouldAttach("x".repeat(ATTACH_MIN_CHARS))).toBe(true);
    expect(shouldAttach(lines(ATTACH_MIN_LINES))).toBe(true);
    expect(shouldAttach("x".repeat(ATTACH_MIN_CHARS - 1))).toBe(false);
    expect(shouldAttach(lines(ATTACH_MIN_LINES - 1))).toBe(false);
  });

  it("doesn't count trailing blank lines", () =>
  {
    expect(shouldAttach(lines(ATTACH_MIN_LINES - 1) + "\n\n\n")).toBe(false);
  });
});

describe("messageForModel", () =>
{
  const pasted = { name: "Pasted text 1", text: "def f():\n    return 1\n" };

  it("sends the query, then each pasted text between markers", () =>
  {
    expect(messageForModel("What does this do?", [pasted])).toBe(
      "What does this do?\n\n--- Pasted text 1 ---\ndef f():\n    return 1\n--- End of Pasted text 1 ---",
    );
  });

  it("works with no typed query, and leaves a plain query alone", () =>
  {
    expect(messageForModel("", [pasted])).toMatch(/^--- Pasted text 1 ---/);
    expect(messageForModel("Hi")).toBe("Hi");
  });
});

describe("sizes and limits", () =>
{
  it("describes the size", () =>
  {
    expect(describeSize("a\nb")).toBe("2 lines · 3 characters");
    expect(describeSize("x".repeat(2345))).toBe("1 line · 2.3k characters");
  });

  it("warns when pasted text would fill most of the context window", () =>
  {
    expect(tooLongForContext([{ name: "p", text: "x".repeat(4000) }], 4096)).toBe(false);
    expect(tooLongForContext([{ name: "p", text: "x".repeat(20000) }], 4096)).toBe(true);
  });
});

describe("attachments in history and saved data", () =>
{
  it("earlier questions are sent to the model with their attachments", () =>
  {
    const history = [
      { role: "user" as const, content: "Summarize", attachments: [{ name: "Pasted text 1", text: "long text" }] },
      { role: "assistant" as const, content: "A summary." },
    ];
    const sent = buildMessages(DEFAULT_SETTINGS, [], history, "Shorter?");

    expect(sent[0].content).toBe("Summarize\n\n--- Pasted text 1 ---\nlong text\n--- End of Pasted text 1 ---");
  });

  it("saved attachments survive loading; malformed ones are dropped", () =>
  {
    const saved = {
      chat: [
        { role: "user", content: "q1", attachments: [{ name: "Pasted text 1", text: "abc" }, { name: 5 }] },
        { role: "user", content: "q2", attachments: "nonsense" },
        { role: "user", content: "q3" },
      ],
    };
    const chat = parseState(saved).chat;

    expect(chat[0]).toEqual({ role: "user", content: "q1", attachments: [{ name: "Pasted text 1", text: "abc" }] });
    expect(chat[1]).toEqual({ role: "user", content: "q2" });
    expect(chat[2]).toEqual({ role: "user", content: "q3" });
    expect(cleanAttachments([])).toBeUndefined();
  });
});

describe("hasPastedText", () =>
{
  it("is true for pasted text, false for none or only the app's own error reports", () =>
  {
    expect(hasPastedText(undefined)).toBe(false);
    expect(hasPastedText([])).toBe(false);
    expect(hasPastedText([{ name: "My code and error", text: "x", fromApp: true }])).toBe(false);
    expect(hasPastedText([{ name: "Pasted text 1", text: "x" }])).toBe(true);
    expect(hasPastedText([{ name: "My code and error", text: "x", fromApp: true }, { name: "Pasted text 1", text: "y" }])).toBe(true);
  });

  it("keeps the app's mark when saved, and drops anything that isn't exactly true", () =>
  {
    expect(cleanAttachments([{ name: "a", text: "b", fromApp: true }, { name: "c", text: "d", fromApp: "yes" }])).toEqual([
      { name: "a", text: "b", fromApp: true },
      { name: "c", text: "d" },
    ]);
  });
});
