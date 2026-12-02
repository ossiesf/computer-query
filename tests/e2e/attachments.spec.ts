import { expect, test, type Page } from "@playwright/test";
import { lastMessage, modelReady, setup } from "./helpers";

const LONG = Array.from({ length: 40 }, (_, i) => `row ${i + 1}: some pasted data`).join("\n");

/** Fires a real paste event on the input, as if the user pressed ⌘V. Returns whether the app took it over. */
async function paste(page: Page, text: string): Promise<boolean>
{
  return page.locator("#input").evaluate((input, t) =>
  {
    const data = new DataTransfer();

    data.setData("text/plain", t);

    const event = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });

    input.dispatchEvent(event);

    return event.defaultPrevented;
  }, text);
}

/** The text of the last user message sent to the model. */
async function lastSentQuestion(page: Page): Promise<string>
{
  return page.evaluate(() =>
  {
    const reqs = (window as unknown as { __fakeLLMRequests: { stream?: boolean; messages: { role: string; content: string }[] }[] }).__fakeLLMRequests;

    return reqs.filter((r) => r.stream === true).at(-1)!.messages.at(-1)!.content;
  });
}

test("a large paste becomes a chip; the model gets the query followed by the pasted text", async ({ page }) =>
{
  await setup(page, { settings: {}, replies: ["It is a list of 40 rows."] });
  await page.goto("/");
  await modelReady(page);

  // Paste: a chip appears above the box, and the box stays empty.
  expect(await paste(page, LONG)).toBe(true);

  const chip = page.locator("#attachments .att-chip");

  await expect(chip).toHaveCount(1);
  await expect(chip).toContainText("Pasted text 1");
  await expect(chip).toContainText("40 lines");
  await expect(page.locator("#input")).toHaveValue("");

  // Type the query and send.
  await page.locator("#input").fill("What is this?");
  await page.locator("#input").press("Enter");
  await expect(lastMessage(page)).toContainText("40 rows");

  expect(await lastSentQuestion(page)).toBe(`What is this?\n\n--- Pasted text 1 ---\n${LONG}\n--- End of Pasted text 1 ---`);

  // The sent question shows the query and a chip, not the whole paste; the input row is clear again.
  const question = page.locator(".msg.user").last();

  await expect(question).toContainText("What is this?");
  await expect(question.locator(".att-chip")).toContainText("Pasted text 1");
  await expect(question.locator(".att-preview")).toBeHidden();
  await expect(page.locator("#attachments")).toBeHidden();

  // Opening the chip shows the text; it's still there after a reload.
  await question.locator(".att-chip summary").click();
  await expect(question.locator(".att-preview")).toContainText("row 40: some pasted data");
  await page.reload();
  await modelReady(page);
  await expect(page.locator(".msg.user").last().locator(".att-chip")).toContainText("Pasted text 1");
});

test("short pastes and typing stay in the box", async ({ page }) =>
{
  await setup(page, { settings: {} });
  await page.goto("/");
  await modelReady(page);

  expect(await paste(page, "a short line")).toBe(false);
  await page.locator("#input").fill("x".repeat(3000)); // typed (not pasted), however long
  await expect(page.locator("#attachments")).toBeHidden();
});

test("attachments can be removed, and wait while a /command runs", async ({ page }) =>
{
  await setup(page, { settings: {}, replies: ["ok"] });
  await page.goto("/");
  await modelReady(page);
  await paste(page, LONG);
  await paste(page, LONG);

  const chips = page.locator("#attachments .att-chip");

  await expect(chips).toHaveCount(2);

  // × removes one; Backspace in the empty box removes the last.
  await page.getByRole("button", { name: "Remove Pasted text 1" }).click();
  await expect(chips).toHaveCount(1);
  await expect(chips).toContainText("Pasted text 2");

  // A /command doesn't take the attachment.
  await page.locator("#input").fill("/notes");
  await page.locator("#input").press("Enter");
  await expect(lastMessage(page)).toContainText("No notes stored.");
  await expect(chips).toHaveCount(1);

  await page.locator("#input").press("Backspace");
  await expect(page.locator("#attachments")).toBeHidden();
});

test("warns when the pasted text may not fit in the model's context", async ({ page }) =>
{
  await setup(page, { settings: {} });
  await page.goto("/");
  await modelReady(page);
  await paste(page, "word ".repeat(12000)); // ~17k tokens, more than most of a 16k window
  await expect(page.locator(".att-warning")).toContainText("may be too long");
});

test("code in an answer to a question with pasted text isn't run automatically; ▶ Run still works", async ({ page }) =>
{
  // Pasted text can carry instructions aimed at the model (prompt injection), so the user decides.
  await setup(page, { settings: {}, replies: ["Here:\n```python\nprint(6 * 7)\n```"] });
  await page.goto("/");
  await modelReady(page);
  expect(await paste(page, LONG)).toBe(true);
  await page.locator("#input").fill("What does this data show?");
  await page.locator("#input").press("Enter");

  const code = lastMessage(page).locator(".code-block");

  await expect(code.locator(".code-output-head")).toContainText("Not run: your question included pasted text, so code isn't run automatically. Press ▶ Run if you trust it");
  await code.getByRole("button", { name: "▶ Run" }).click();
  await expect(code.locator(".code-output pre")).toHaveText("42", { timeout: 60_000 });
});
