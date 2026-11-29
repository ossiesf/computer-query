import { describe, expect, it } from "vitest";
import { parseStats, replyFacts } from "../../src/replyFacts";
import { parseState } from "../../src/storage";

const stats = "prompt 81 tok · output 217 tok · 24.5 tok/s · first token 0.25s";

describe("replyFacts", () =>
{
  it("turns the tag and stats line into label/value rows", () =>
  {
    const facts = replyFacts(
      { tag: "style: not checked · thinking", stats, styleLog: ["Context: 3 recent exchanges · ~0.4k of 16.4k tokens"] },
      { showStats: true, modelName: "Qwen3-1.7B" },
    );

    expect(facts.map((f) => [f.label, f.value])).toEqual([
      ["Model", "Qwen3-1.7B"],
      ["Think", "on"],
      ["Prompt", "81 tokens"],
      ["Answer", "217 tokens"],
      ["Speed", "24.5 tokens/s"],
      ["First word", "after 0.25 s"],
      ["Context", "3 recent exchanges · ~0.4k of 16.4k tokens"],
    ]);
    expect(replyFacts({ tag: "style: ok" }, { showStats: false })).toEqual([{ label: "Style", value: "ok", tone: undefined, isStyle: true }]);
  });

  it("explains stops and repeats, and hides stats when they're turned off", () =>
  {
    const facts = replyFacts({ tag: "stopped", stats }, { showStats: false });

    expect(facts).toEqual([{ label: "Stopped", value: "yes, partial answer" }]);
    expect(replyFacts({ tag: "style: ok · answered again (repeat)" }, { showStats: true }).map((f) => f.label)).toEqual(["Style", "Repeat"]);
  });

  it("reads stats saved by older versions, including unknown values", () =>
  {
    expect(parseStats("prompt 5 tok · output 2 tok · ? tok/s · first token ?s")).toEqual({ prompt: "5", output: "2", speed: "?", firstToken: "?" });
  });

  it("adds rows for the code and math checks", () =>
  {
    const facts = replyFacts(
      { codeRuns: [{ block: 0, status: "ok", output: "6\n" }], codeFixed: true, math: { checked: 2, wrong: [{ expression: "17 × 23", stated: 381, actual: 391 }], fixed: true } },
      { showStats: false },
    );

    expect(facts.map((f) => [f.label, f.value])).toEqual([["Code", "crashed, fixed after 1 try (1 block ran)"], ["Math", "1 corrected (calculator)"]]);
    expect(replyFacts({ math: { checked: 3, wrong: [] } }, { showStats: false })[0].value).toBe("3 checked ✓");
  });

  it("check results saved with a reply survive a reload", () =>
  {
    const meta = {
      codeRuns: [{ block: 0, status: "ok", output: "6\n", ms: 3 }], codeFixed: true,
      math: { checked: 1, wrong: [], fixed: undefined }, firstAttempt: "old", firstAttemptReason: "Its code crashed: NameError",
    };
    const [reply] = parseState({ chat: [{ role: "assistant", content: "new", meta }] }).chat;

    expect(reply).toEqual({ role: "assistant", content: "new", meta });
  });
});
