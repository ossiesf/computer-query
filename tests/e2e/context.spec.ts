import { expect, test, type Page } from "@playwright/test";
import { fact, lastMessage, modelReady, send, setup, status } from "./helpers";

type Msg = { role: string; content: string };

/** The messages of the last streamed (answer) request the app sent to the model. */
async function lastAnswerRequest(page: Page): Promise<Msg[]>
{
  return page.evaluate(() =>
  {
    const reqs = (window as unknown as { __fakeLLMRequests: { stream?: boolean; messages: Msg[] }[] }).__fakeLLMRequests;

    return reqs.filter((r) => r.stream === true).at(-1)!.messages;
  });
}

test("exchanges that fall out of the window are summarized, and the summary is sent with later questions", async ({ page }) =>
{
  await setup(page, {
    settings: { historyTurns: 2 },
    replies: ["a1", "a2", "a3", "a4", "a5"],
    summaries: ["The user asked about loops in Python."],
  });
  await page.goto("/");
  await modelReady(page);

  for (const q of ["q1 loops?", "q2", "q3"]) await send(page, q);
  await expect(lastMessage(page)).toContainText("a3");

  // q4: only the last 2 exchanges fit the turn limit, so exchange 1 drops out and gets summarized.
  await send(page, "q4");
  await expect(lastMessage(page)).toContainText("a4");
  await expect(status(page)).toContainText("Older messages summarized (1 more exchange)");

  // q5: the summary rides along in the system message; only the 2 newest exchanges are sent in full.
  await send(page, "q5");
  await expect(lastMessage(page)).toContainText("a5");

  const sent = await lastAnswerRequest(page);

  expect(sent[0]).toEqual({ role: "system", content: expect.stringContaining("The user asked about loops in Python.") });
  expect(sent.filter((m) => m.role === "user").map((m) => m.content)).toEqual(["q3", "q4", "q5"]);

  // What was sent is described on the reply.
  await expect(fact(lastMessage(page), "Context")).toContainText("2 recent exchanges · summary of earlier ones");

  // Clear chat deletes the summary too.
  await page.locator("#clearChatButton").click();
  await page.locator("#clearChatButton").click();
  await send(page, "q6");
  expect((await lastAnswerRequest(page)).map((m) => m.role)).toEqual(["user"]);
});

test("a question too long for the context isn't sent; it goes back to the input box", async ({ page }) =>
{
  await setup(page, { settings: { contextWindow: 2048 } });
  await page.goto("/");
  await modelReady(page, "Qwen2.5-1.5B-Instruct (f16) · context 2,048 tokens");

  const huge = "word ".repeat(3000); // ~4k tokens

  await send(page, `Summarize: ${huge}`);
  await expect(status(page)).toContainText("Not sent: this question is about");
  await expect(page.locator(".msg.user")).toHaveCount(0);
  await expect(page.locator("#input")).toHaveValue(/^Summarize: word word/);
});
