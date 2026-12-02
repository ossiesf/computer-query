import { expect, test, type Page } from "@playwright/test";
import { setup } from "./helpers";

type Request = { stream?: boolean; temperature?: number; messages: { role: string; content: string }[] };

/** The streamed requests the fake model received, in order. */
async function requests(page: Page): Promise<Request[]>
{
  return page.evaluate(() => (window as unknown as { __fakeLLMRequests: Request[] }).__fakeLLMRequests.filter((r) => r.stream));
}

/** Opens the Compare page and waits until the model is ready. */
async function openCompare(page: Page): Promise<void>
{
  await page.goto("/compare.html");
  await expect(page.locator("#cmpStatus")).toContainText("Ready", { timeout: 15_000 });
}

test("side by side: A answers with the defaults, B with your settings and instructions", async ({ page }) =>
{
  await setup(page, { replies: ["A's answer.", "B's answer, terse."] });
  await openCompare(page);

  // B: a preset and a higher temperature.
  await page.locator("#preset").selectOption({ label: "Terse" });
  await page.locator("#b-temperature").fill("1.1");
  await page.locator("#question").fill("Why is the sky blue?");
  await page.getByRole("button", { name: "Ask both" }).click();

  await expect(page.locator("#colA .answer")).toHaveText("A's answer.");
  await expect(page.locator("#colB .answer")).toHaveText("B's answer, terse.");
  await expect(page.locator("#colA .facts")).toContainText("temperature 0.3");
  await expect(page.locator("#colB .facts")).toContainText("temperature 1.1");
  await expect(page.locator("#colB .facts")).toContainText("with instructions");

  const [a, b] = (await requests(page)).slice(-2);

  expect(a.messages).toEqual([{ role: "user", content: "Why is the sky blue?" }]);
  expect(a.temperature).toBe(0.3);
  expect(b.messages[0]).toEqual({ role: "system", content: expect.stringContaining("at most two sentences") });
  expect(b.temperature).toBe(1.1);
});

test("conversation: A and B take turns for the chosen number of turns, each seeing the other's lines", async ({ page }) =>
{
  await setup(page, { replies: ["Cats are best.", "Dogs are better.", "Cats nap more.", "Dogs fetch."] });
  await openCompare(page);
  await page.getByRole("tab", { name: "Conversation" }).click();
  await page.locator("#topic").fill("cats vs dogs");
  await page.locator("#turns").fill("4");
  await page.locator("#turns").dispatchEvent("change");
  await page.getByRole("button", { name: "Start" }).click();

  await expect(page.locator("#cmpStatus")).toHaveText(/^Done: 4 turns with /);
  await expect(page.locator(".turn")).toHaveCount(4);
  await expect(page.locator(".turn .who")).toHaveText(["A · defaults", "B · your settings", "A · defaults", "B · your settings"]);

  // B's second turn sees A's lines as messages to it, and its own as its replies.
  const last = (await requests(page)).at(-1)!;

  expect(last.messages.slice(1).map((m) => [m.role, m.content])).toEqual([
    ["user", "Cats are best."], ["assistant", "Dogs are better."], ["user", "Cats nap more."],
  ]);
});

test("bicker mode names the speakers and tells them to disagree playfully", async ({ page }) =>
{
  await setup(page, { replies: ["Pineapple belongs on pizza!", "Absolutely not."] });
  await openCompare(page);
  await page.getByRole("tab", { name: "Conversation" }).click();
  await page.locator("#bicker").check();
  await page.locator("#topic").fill("pineapple on pizza");
  await page.locator("#turns").fill("2");
  await page.locator("#turns").dispatchEvent("change");
  await page.getByRole("button", { name: "Start" }).click();

  await expect(page.locator(".turn .who")).toHaveText(["Ada (A)", "Bix (B)"]);

  const system = (await requests(page)).at(-1)!.messages[0].content;

  expect(system).toContain("You are Bix, debating Ada");
  expect(system).toContain("no insults");
});

test("B's settings are saved for next time, and Reset B puts them back", async ({ page }) =>
{
  await setup(page);
  await openCompare(page);
  await page.locator("#b-temperature").fill("1.4");
  await page.locator("#preset").selectOption({ label: "Pirate" });
  await page.reload();
  await expect(page.locator("#b-temperature-value")).toHaveText("1.4");
  await expect(page.locator("#bPrompt")).toHaveValue(/pirate/);
  await page.getByRole("button", { name: "Reset B to defaults" }).click();
  await expect(page.locator("#b-temperature-value")).toHaveText("0.3");
  await expect(page.locator("#bPrompt")).toHaveValue("");
});

test("without WebGPU, Compare says so and points to the Network page", async ({ page }) =>
{
  await setup(page, { gpu: { none: true } });
  await page.goto("/compare.html");
  await expect(page.locator("#cmpStatus")).toContainText("Compare needs WebGPU");
  await expect(page.getByRole("button", { name: "Ask both" })).toBeDisabled();
});

test("the model is always shown, and picking another one here doesn't change the chat's", async ({ page }) =>
{
  await setup(page, { replies: ["One.", "Two."] });
  await openCompare(page);

  const menu = page.locator("#cmpModel");

  await expect(menu.locator("option:checked")).toHaveText(/^Same as chat: Qwen2\.5 1\.5B/);
  await menu.selectOption("qwen3_17b");
  await expect(page.locator("#cmpStatus")).toHaveText("Ready: Qwen3 1.7B.");
  await page.locator("#question").fill("Hi");
  await page.getByRole("button", { name: "Ask both" }).click();
  await expect(page.locator("#colB .facts")).toContainText("Qwen3 1.7B");

  // Remembered on this page; the chat still uses its own choice.
  await page.reload();
  await expect(menu).toHaveValue("qwen3_17b");
  await page.goto("/");
  await expect(page.locator("#modelPicker")).toHaveValue("auto");
});
