import { expect, test, type Page } from "@playwright/test";
import { setup } from "./helpers";

/** Draws a stroke on the pad through the given points (pad pixels, 0–280). */
async function draw(page: Page, points: [number, number][]): Promise<void>
{
  const box = (await page.locator("#pad").boundingBox())!;
  const at = ([x, y]: [number, number]): [number, number] => [box.x + (x * box.width) / 280, box.y + (y * box.height) / 280];

  await page.mouse.move(...at(points[0]));
  await page.mouse.down();
  for (const p of points.slice(1)) await page.mouse.move(...at(p), { steps: 6 });
  await page.mouse.up();
}

test("drawing a 1 lights up the layers and the network says 1", async ({ page }) =>
{
  await page.goto("/network.html");
  await expect(page.locator("#prediction")).toHaveText("Draw a digit to start.");
  await expect(page.locator("#hidden0 .neuron")).toHaveCount(32);
  await expect(page.locator("#hidden1 .neuron")).toHaveCount(16);
  await expect(page.locator("#outputs .output")).toHaveCount(10);

  await draw(page, [[140, 40], [140, 240]]);

  await expect(page.locator("#prediction")).toHaveText(/^Looks like a 1 \(\d+% sure\)$/);
  await expect(page.locator("#outputs .output.best .digit")).toHaveText("1");
  expect(await page.locator("#hidden0 .neuron:not(.off)").count()).toBeGreaterThan(0);

  // Clear empties everything again.
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(page.locator("#prediction")).toHaveText("Draw a digit to start.");
  await expect(page.locator("#outputs .output.best")).toHaveCount(0);
});

test("a real test digit is recognized, and the page works without WebGPU", async ({ page }) =>
{
  // The network runs on the CPU: no GPU needed, unlike the chat.
  await page.addInitScript(() => Object.defineProperty(navigator, "gpu", { value: undefined }));
  await page.goto("/network.html");
  await page.getByRole("button", { name: "Try a test digit" }).click();
  await expect(page.locator("#prediction")).toHaveText(/^Looks like a \d \(\d+% sure\)$/);
  await expect(page.locator("#about")).toContainText("784 → 32 → 16 → 10");
});

test("a browser that can't run the chat is pointed to the Network page, which works without a GPU", async ({ page }) =>
{
  await setup(page, { gpu: { none: true } });
  await page.goto("/");
  await page.getByRole("alert").getByRole("link", { name: "Inside a network" }).click();
  await expect(page).toHaveURL(/network\.html$/);
  await page.getByRole("button", { name: "Try a test digit" }).click();
  await expect(page.locator("#prediction")).toHaveText(/^Looks like a \d/);
});

test("the chat links to the Network page and back", async ({ page }) =>
{
  await setup(page);
  await page.goto("/");
  await page.getByRole("link", { name: "Network" }).click();
  await expect(page).toHaveURL(/network\.html$/);
  await page.getByRole("link", { name: "← Chat" }).click();
  await expect(page.locator("#input")).toBeVisible();
});
