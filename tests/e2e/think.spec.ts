import { expect, test } from "@playwright/test";
import { fact, lastMessage, modelReady, pickModel, send, setup } from "./helpers";

test("clicking Think with a model that can't reason switches to Qwen3 1.7B and loads it", async ({ page }) =>
{
  await setup(page);
  await page.goto("/");
  await modelReady(page, "Qwen2.5-1.5B-Instruct"); // Auto's pick here, which can't think

  const think = page.locator("#thinkButton");

  await expect(think).toHaveAttribute("title", /Click to switch to Qwen3 1.7B/);

  await think.click();
  await expect(think).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#modelPicker")).toHaveValue("qwen3_17b");
  await modelReady(page, "Qwen3-1.7B");
  await expect(page.locator("#thinkState")).toHaveText("on");
  await expect(think).toHaveAttribute("title", /Click to turn off/);
});

test("Think stays on but explains when the loaded model can't use it", async ({ page }) =>
{
  await setup(page);
  await page.goto("/");
  await page.locator("#thinkButton").click(); // switches to Qwen3 1.7B
  await modelReady(page, "Qwen3-1.7B");
  await pickModel(page, "qwen15");            // the user picks a model that can't reason
  await modelReady(page, "Qwen2.5-1.5B-Instruct");
  await expect(page.locator("#thinkState")).toHaveText("on");
  await expect(page.locator("#thinkButton")).toHaveAttribute("title", /Load a Qwen model to use Think/);
});

test("one click turns thinking on; reasoning is shown but kept out of the answer", async ({ page }) =>
{
  await setup(page);
  await page.goto("/");
  await pickModel(page, "qwen3_17b");
  await modelReady(page, "Qwen3-1.7B");

  const think = page.locator("#thinkButton");

  await think.click();
  await expect(think).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#thinkState")).toHaveText("on");

  await send(page, "How do plants make food?");

  const reply = lastMessage(page);

  await expect(reply.locator(".body")).toHaveText("Photosynthesis: plants convert light into sugar.");
  await expect(fact(reply, "Style")).toHaveText("ok");
  await expect(fact(reply, "Think")).toHaveText("on"); // "I think" in the reasoning doesn't fail the check
  await expect(reply.locator("details.reasoning summary")).toHaveText(/Reasoning \(\d+ words\)/);

  type Req = { stream?: boolean; extra_body?: unknown; max_tokens: number };

  const requests = await page.evaluate(() => (window as unknown as { __fakeLLMRequests: Req[] }).__fakeLLMRequests);
  const answer = requests.filter((r) => r.stream === true).at(-1);
  const styleCheck = requests.filter((r) => r.stream === false).at(-1);

  expect(answer?.extra_body).toEqual({ enable_thinking: true });
  expect(answer?.max_tokens).toBe(512 + 1536);
  expect(styleCheck?.extra_body).toEqual({ enable_thinking: false }); // the quick check never reasons

  // The toggle is remembered, and a second click turns it off.
  await page.reload();
  await expect(think).toHaveAttribute("aria-pressed", "true");
  await think.click();
  await expect(think).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#thinkState")).toHaveText("off");
});

test("the Think button keeps the same size when toggled", async ({ page }) =>
{
  await setup(page);
  await page.goto("/");
  await pickModel(page, "qwen3_17b");

  const think = page.locator("#thinkButton");
  const before = await think.boundingBox();

  await think.click();
  await expect(page.locator("#thinkState")).toHaveText("on");

  const after = await think.boundingBox();

  expect(after?.width).toBe(before?.width);
  expect(after?.height).toBe(before?.height);
  await expect(think.locator(".think-label")).toHaveText("Think");
  await expect(think.locator("#thinkState")).toHaveText("on"); // the state label sits inside the button
});

test("the notice is centered under the input box", async ({ page }) =>
{
  await setup(page);
  await page.goto("/");

  const input = await page.locator("#input").boundingBox();
  const notice = await page.locator(".notice").boundingBox();
  const center = (b: { x: number; width: number }) => b.x + b.width / 2;

  expect(Math.abs(center(notice!) - center(input!))).toBeLessThan(1);
  expect(notice!.y).toBeGreaterThan(input!.y + input!.height);

  // Two lines: the warning, then the privacy note.
  const lines = page.locator(".notice span");

  await expect(lines).toHaveText(["Models make mistakes, so verify important facts.", "All your data stays on your device."]);

  const [first, second] = await Promise.all([lines.nth(0).boundingBox(), lines.nth(1).boundingBox()]);

  expect(second!.y).toBeGreaterThan(first!.y);
});

test("reasoning streams into its own area as it's written, then collapses when the answer starts", async ({ page }) =>
{
  await setup(page, { settings: {}, wordMs: 120 });
  await page.goto("/");
  await pickModel(page, "qwen3_17b");
  await modelReady(page, "Qwen3-1.7B");
  await page.locator("#thinkButton").click();
  await send(page, "How do plants make food?");

  const reply = lastMessage(page);
  const reasoning = reply.locator("details.reasoning");

  // While thinking: the area is open, labeled "Thinking…", and shows words before the answer has any.
  await expect(reasoning).toHaveAttribute("open", "");
  await expect(reasoning.locator("summary")).toHaveText(/^Thinking… \(\d+ words\)$/);
  await expect(reasoning.locator(".reasoning-body")).toContainText("I need to recall");
  await expect(reply.locator(".body")).not.toContainText("Photosynthesis");

  // Once the answer starts, it collapses to "Reasoning (N words)" and the answer streams below.
  await expect(reply.locator(".body")).toHaveText("Photosynthesis: plants convert light into sugar.");
  await expect(reasoning).not.toHaveAttribute("open", "");
  await expect(reasoning.locator("summary")).toHaveText(/^Reasoning \(\d+ words\)$/);
});

test("with Think on, Qwen's recommended thinking sampling is sent unless you've changed the sliders", async ({ page }) =>
{
  const sent = async (): Promise<{ temperature?: number; top_p?: number }> =>
    page.evaluate(() => (window as unknown as { __fakeLLMRequests: { temperature?: number; top_p?: number; stream?: boolean }[] }).__fakeLLMRequests.filter((r) => r.stream).at(-1)!);

  await setup(page, { replies: ["One.", "Two.", "Three."] });
  await page.goto("/");
  await page.locator("#thinkButton").click();
  await modelReady(page, "Qwen3-1.7B");
  await send(page, "Think about this");
  await expect(lastMessage(page)).toContainText("One.");
  expect(await sent()).toMatchObject({ temperature: 0.6, top_p: 0.95 });

  // Think off: the usual defaults.
  await page.locator("#thinkButton").click();
  await send(page, "And this");
  await expect(lastMessage(page)).toContainText("Two.");
  expect(await sent()).toMatchObject({ temperature: 0.3, top_p: 0.9 });

  // Your own temperature is respected even with Think on.
  await page.locator("#thinkButton").click();
  await page.locator("#settingsButton").click();
  await page.locator("#slider-temperature").fill("0.5");
  await page.locator("#closeSettings").click();
  await send(page, "And again");
  await expect(lastMessage(page)).toContainText("Three.");
  expect(await sent()).toMatchObject({ temperature: 0.5, top_p: 0.9 });
});

test("Think is disabled until a model has loaded, and while a new one loads", async ({ page }) =>
{
  await setup(page, { phaseMs: 400 });
  await page.goto("/");

  const think = page.locator("#thinkButton");

  await expect(think).toBeDisabled();
  await expect(think).toHaveAttribute("title", /Available once the model has loaded/);
  await modelReady(page, "Qwen2.5-1.5B-Instruct");
  await expect(think).toBeEnabled();

  await pickModel(page, "qwen3_17b");
  await expect(think).toBeDisabled();
  await modelReady(page, "Qwen3-1.7B");
  await expect(think).toBeEnabled();
});
