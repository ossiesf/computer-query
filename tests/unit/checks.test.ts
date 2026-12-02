import { describe, expect, it } from "vitest";
import {
  capOutput, checkAnswer, codeBlocks, codeFixPrompt, describeRuns, errorTail, evaluate, findCalculations, formatNumber,
  errorReport, mathFixPrompt, missingModule, needsFix, PASTED_NOT_RUN, pythonBlocks, skipReason, withEdits, type CheckTools, type CodeRun,
} from "../../src/checks";
import { parseState } from "../../src/storage";

// ---------- Python ----------

describe("finding code blocks", () =>
{
  it("numbers every code block in reading order, including inside lists", () =>
  {
    const answer = "Steps:\n\n1. Load:\n   ```python\n   x = 1\n   ```\n2. Show:\n   ```js\n   console.log(1)\n   ```\n\n```py\nprint(x)\n```";

    expect(codeBlocks(answer).map((b) => [b.block, b.lang])).toEqual([[0, "python"], [1, "js"], [2, "py"]]);
    expect(pythonBlocks(answer).map((b) => b.block)).toEqual([0, 2]);
  });
});

describe("what can run here", () =>
{
  it("skips code that needs input, files, the internet, or is a console session", () =>
  {
    expect(skipReason("name = input('Name? ')")).toBe("needs keyboard input");
    expect(skipReason("with open('data.csv') as f: pass")).toBe("reads or writes files");
    expect(skipReason("import requests")).toBe("needs the internet");
    expect(skipReason(">>> 1 + 1\n2")).toBe("looks like a console session, not a program");
    expect(skipReason("for i in range(3):\n    print(i)")).toBeNull();
  });

  it("recognizes a missing package", () =>
  {
    expect(missingModule("Traceback ...\nModuleNotFoundError: No module named 'numpy'")).toBe("numpy");
    expect(missingModule("NameError: name 'x' is not defined")).toBeNull();
  });
});

describe("errors and fixes", () =>
{
  const runs: CodeRun[] = [{ block: 0, status: "error", output: "", error: "NameError: name 'x' is not defined" }];

  it("keeps the useful end of a traceback, without Python's own files", () =>
  {
    // As Pyodide reports it (from a real run): its own frames first, then the user's code.
    const tb = [
      "Traceback (most recent call last):",
      '  File "/lib/python3.13/site-packages/_pyodide/_base.py", line 597, in eval_code_async',
      "    .run_async(globals, locals)",
      "    coroutine = eval(self.code, globals, locals)",
      '  File "<exec>", line 1, in <module>',
      "NameError: name 'undefined_name' is not defined",
    ].join("\n");

    expect(errorTail(tb)).toBe("  File \"<exec>\", line 1, in <module>\nNameError: name 'undefined_name' is not defined");
  });

  it("asks for a fix only after a crash", () =>
  {
    expect(needsFix(runs)).toBe(true);
    expect(needsFix([{ block: 0, status: "skipped", output: "", note: "needs keyboard input" }])).toBe(false);
    expect(needsFix([{ block: 0, status: "timeout", output: "" }])).toBe(false);
  });

  it("gives the model the code and its error", () =>
  {
    const prompt = codeFixPrompt(runs, [{ block: 0, lang: "python", code: "print(x)" }]);

    expect(prompt).toContain("```python\nprint(x)\n```");
    expect(prompt).toContain("NameError: name 'x' is not defined");
    expect(prompt).toContain("Rewrite your whole answer with working code.");
  });

  it("describes the result in one line", () =>
  {
    const ok: CodeRun = { block: 0, status: "ok", output: "1\n" };

    expect(describeRuns([ok, { ...ok, block: 1 }], undefined)).toBe("ran ✓ (2 blocks)");
    expect(describeRuns([ok], true)).toBe("crashed, fixed after 1 try (1 block ran)");
    expect(describeRuns(runs, false)).toBe("crashed; the fix didn't help");
    expect(describeRuns([{ block: 0, status: "timeout", output: "" }], undefined)).toBe("stopped after 5 s");
  });

  it("cuts very long output", () =>
  {
    expect(capOutput("x".repeat(10000))).toMatch(/^x{4000}\n… \(output cut at 4,000 characters\)$/);
  });
});

// ---------- Math ----------

describe("evaluate", () =>
{
  it("does arithmetic with the right precedence", () =>
  {
    expect(evaluate("17 × 23")).toBe(391);
    expect(evaluate("2 + 3 * 4")).toBe(14);
    expect(evaluate("(2 + 3) * 4")).toBe(20);
    expect(evaluate("2^3^2")).toBe(512); // right-associative
    expect(evaluate("2 ** 10")).toBe(1024);
    expect(evaluate("100 ÷ 8")).toBe(12.5);
    expect(evaluate("-3 − 4")).toBe(-7);
    expect(evaluate("15% * 80")).toBe(12);
    expect(evaluate("√16 + sqrt(9)")).toBe(7);
    expect(evaluate("1,000 * 3")).toBe(3000);
  });

  it("refuses anything that isn't arithmetic (no eval)", () =>
  {
    for (const bad of ["alert(1)", "x + 2", "2 +", "(2 + 3", "process.exit()", "", "1 / 0"]) expect(evaluate(bad)).toBeNull();
  });
});

describe("findCalculations", () =>
{
  it("finds calculations in the prose and checks them", () =>
  {
    const found = findCalculations("First, 17 × 23 = 381. Then 391 + 9 = 400, and 2^10 = 1,024.");

    expect(found.map((c) => [c.expression, c.stated, c.actual, c.ok])).toEqual([
      ["17 × 23", 381, 391, false],
      ["391 + 9", 400, 400, true],
      ["2^10", 1024, 1024, true],
    ]);
  });

  it("accepts results rounded to the decimals written", () =>
  {
    expect(findCalculations("22 / 7 = 3.14 and 10 / 3 = 3.33 and 2 / 3 = 0.67").every((c) => c.ok)).toBe(true);
    expect(findCalculations("10 / 3 = 3.5")[0].ok).toBe(false);
  });

  it("ignores algebra, plain statements, and anything in code", () =>
  {
    expect(findCalculations("Let x = 5. Then 2x = 10. Step 1 = start.")).toEqual([]);
    expect(findCalculations("```python\nprint(17 * 23 = 381)\n```\nUse `2 * 2 = 5` in code.")).toEqual([]);
  });
});

describe("fix prompt", () =>
{
  it("tells the model exactly which results are wrong", () =>
  {
    const prompt = mathFixPrompt(findCalculations("17 × 23 = 381").filter((c) => !c.ok));

    expect(prompt).toContain("- 17 × 23 = 391 (your answer says 381)");
    expect(prompt).toContain("Rewrite your whole answer with the corrected numbers");
  });

  it("formats numbers without float noise", () =>
  {
    expect(formatNumber(0.1 + 0.2)).toBe("0.3");
    expect(formatNumber(1024)).toBe("1,024");
  });
});

// ---------- The scripted check ----------

const BROKEN = "Sum:\n\n```python\nprint(totl)\n```";
const FIXED = "Sum:\n\n```python\nprint(1 + 2)\n```";
const CRASH: CodeRun = { block: 0, status: "error", output: "", error: "Traceback\nNameError: name 'totl' is not defined" };
const RAN: CodeRun = { block: 0, status: "ok", output: "3\n" };

/** Fake tools: `runs` answers each run in turn, `fixes` each fix in turn; everything is recorded. */
function fakeTools(runs: CodeRun[][], fixes: (string | null)[])
{
  const calls = { run: 0, fix: [] as string[], notes: [] as string[] };
  const tools: CheckTools = {
    run: async () => runs[calls.run++] ?? [],
    fix: async (_answer, evidence) =>
    {
      calls.fix.push(evidence);

      return fixes.shift() ?? null;
    },
    note: (text) => calls.notes.push(text),
    stopped: () => false,
  };

  return { tools, calls };
}

const both = { runPython: true, checkMath: true };

describe("checkAnswer", () =>
{
  it("leaves an answer with nothing to check alone", async () =>
  {
    const { tools, calls } = fakeTools([], []);
    const checked = await checkAnswer("Photosynthesis turns light into sugar.", both, tools);

    expect(checked).toEqual({ text: "Photosynthesis turns light into sugar." });
    expect(calls.run).toBe(0);
  });

  it("runs working code once and keeps the answer", async () =>
  {
    const { tools, calls } = fakeTools([[RAN]], []);
    const checked = await checkAnswer(FIXED, both, tools);

    expect(checked.text).toBe(FIXED);
    expect(checked.codeRuns).toEqual([RAN]);
    expect(calls.fix).toEqual([]);
  });

  it("sends a crash to the model, runs the fix, and keeps the first attempt", async () =>
  {
    const { tools, calls } = fakeTools([[CRASH], [RAN]], [FIXED]);
    const checked = await checkAnswer(BROKEN, both, tools);

    expect(calls.fix[0]).toContain("NameError");
    expect(checked).toMatchObject({
      text: FIXED,
      codeRuns: [RAN],
      codeFixed: true,
      firstAttempt: BROKEN,
      firstAttemptReason: "Its code crashed: NameError: name 'totl' is not defined",
    });
  });

  it("keeps the crashed answer when the fix fails", async () =>
  {
    const { tools } = fakeTools([[CRASH]], [null]);
    const checked = await checkAnswer(BROKEN, both, tools);

    expect(checked.text).toBe(BROKEN);
    expect(checked.firstAttempt).toBeUndefined();
  });

  it("corrects wrong arithmetic once and records the result", async () =>
  {
    const { tools, calls } = fakeTools([], ["So 17 × 23 = 391."]);
    const checked = await checkAnswer("So 17 × 23 = 381.", both, tools);

    expect(calls.fix).toHaveLength(1);
    expect(checked.text).toBe("So 17 × 23 = 391.");
    expect(checked.math).toEqual({ checked: 1, wrong: [{ expression: "17 × 23", stated: 381, actual: 391 }], fixed: true });
    expect(checked.firstAttemptReason).toContain("17 × 23 = 381");
  });

  it("doesn't run code automatically when the question included pasted text, but still checks the math", async () =>
  {
    const { tools, calls } = fakeTools([[CRASH]], ["So 17 × 23 = 391."]);
    const checked = await checkAnswer(BROKEN + "\n\nSo 17 × 23 = 381.", { ...both, pasted: true }, tools);

    expect(calls.run).toBe(0);
    expect(checked.codeRuns).toEqual([{ block: 0, status: "skipped", output: "", note: PASTED_NOT_RUN }]);
    expect(checked.math?.fixed).toBe(true);
  });

  it("skips checks that are turned off", async () =>
  {
    const { tools, calls } = fakeTools([[CRASH]], []);
    const checked = await checkAnswer(BROKEN + "\n\n2 + 2 = 5", { runPython: false, checkMath: false }, tools);

    expect(calls.run).toBe(0);
    expect(checked.math).toBeUndefined();
  });

  it("stops after Stop", async () =>
  {
    const { tools, calls } = fakeTools([[CRASH]], [FIXED]);

    tools.stopped = () => true;

    await checkAnswer(BROKEN, both, tools);
    expect(calls.run).toBe(0);
  });

  it("marks code as not run (never crashed) when Python itself fails, and keeps the answer", async () =>
  {
    const { tools, calls } = fakeTools([], []);

    tools.run = async () =>
    {
      throw new Error("Python couldn't load: Failed to fetch dynamically imported module: http://localhost:5173/pyodide/pyodide.mjs");
    };

    const checked = await checkAnswer(BROKEN, both, tools);

    expect(checked.text).toBe(BROKEN);
    expect(calls.fix).toEqual([]);
    expect(checked.codeRuns).toEqual([{
      block: 0, status: "skipped", output: "",
      note: "Python didn't load (Failed to fetch dynamically imported module: http://localhost:5173/pyodide/pyodide.mjs)",
    }]);
  });
});

// ---------- Your edits ----------

describe("withEdits", () =>
{
  const answer = "First:\n```python\nprint(1)\n```\nThen:\n```js\nx()\n```\nLast:\n```python\nprint(3)\n```";

  it("swaps in edited code by block number and leaves the rest as the model wrote it", () =>
  {
    const blocks = withEdits(pythonBlocks(answer), { 2: "print(30)" });

    expect(blocks.map((b) => [b.block, b.code])).toEqual([[0, "print(1)"], [2, "print(30)"]]);
  });

  it("saved edits survive loading; malformed ones are dropped, and old styling still migrates", () =>
  {
    const saved = {
      chat: [
        { role: "assistant", content: "a", codeEdits: { 0: "print(2)", x: "bad", 1: 7 } },
        { role: "assistant", content: "b", codeEdits: ["nonsense"] },
        { role: "assistant", content: "c", codeEdits: { 0: "y" }, meta: { cls: "warn" } },
        {
          role: "assistant", content: "d", codeEdits: { 0: "print(2)" },
          editRuns: { 0: { block: 0, status: "ok", output: "2\n" }, 1: { block: 1, status: "ok", output: "x" }, 2: "bad" },
        },
        { role: "assistant", content: "e", editRuns: { 0: { block: 0, status: "ok", output: "orphan" } } },
      ],
    };
    const chat = parseState(saved).chat;

    expect(chat[0]).toEqual({ role: "assistant", content: "a", codeEdits: { 0: "print(2)" } });
    expect(chat[1]).toEqual({ role: "assistant", content: "b" });
    expect(chat[2]).toEqual({ role: "assistant", content: "c", codeEdits: { 0: "y" }, meta: { tone: "warn" } });
    // An edit's saved output is kept; outputs of blocks that aren't edited (or malformed ones) are dropped.
    expect(chat[3]).toEqual({ role: "assistant", content: "d", codeEdits: { 0: "print(2)" }, editRuns: { 0: { block: 0, status: "ok", output: "2\n" } } });
    expect(chat[4]).toEqual({ role: "assistant", content: "e" });
  });

  it("changes nothing without edits", () =>
  {
    expect(withEdits(pythonBlocks(answer), undefined)).toEqual(pythonBlocks(answer));
  });
});

// ---------- Ask about this error ----------

describe("errorReport", () =>
{
  it("asks what's wrong, with the code as run, what it printed, and the error", () =>
  {
    const report = errorReport("print('start')\nprint(totl)\n", "python", {
      block: 0, status: "error", output: "start\n", error: "NameError: name 'totl' is not defined",
    });

    expect(report.question).toBe("My code crashed. What's wrong, and how do I fix it?");
    expect(report.attachment).toEqual({
      name: "My code and error",
      fromApp: true,
      text: "```python\nprint('start')\nprint(totl)\n```\n\nIt printed:\nstart\n\nError:\nNameError: name 'totl' is not defined",
    });
  });

  it("explains a timeout instead of an error", () =>
  {
    const report = errorReport("while True:\n    pass", "py", { block: 0, status: "timeout", output: "", note: "stopped after 5 seconds" });

    expect(report.question).toContain("ran for more than 5 seconds");
    expect(report.attachment.name).toBe("My code (timed out)");
    expect(report.attachment.text).toBe("```py\nwhile True:\n    pass\n```\n\nIt was stopped after 5 seconds.");
  });
});
