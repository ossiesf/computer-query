import { expect, test } from "@playwright/test";
import { modelReady, setup } from "./helpers";

const SAFARI_17 = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15";
const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

test("a browser without WebGPU gets a full-page message instead of the app", async ({ page }) =>
{
  await setup(page, { gpu: { none: true, userAgent: CHROME } });
  await page.goto("/");

  const message = page.getByRole("alert");

  await expect(message).toContainText("This browser doesn't support WebGPU, which Computer Query needs.");
  await expect(message).toContainText("Use a recent version of Chrome or Edge, or Safari 26 or later");
  await expect(page.locator("main")).toBeHidden();
});

test("an older Safari is named, with how to fix it", async ({ page }) =>
{
  await setup(page, { gpu: { none: true, userAgent: SAFARI_17 } });
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("You're using Safari 17.6. Update to Safari 26 or later (macOS 26 or iOS 26), or use a recent Chrome or Edge.");
});

test("WebGPU without a usable graphics chip says so", async ({ page }) =>
{
  await setup(page, { gpu: { noAdapter: true } });
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("couldn't find a graphics chip it can use");
  await expect(page.locator("main")).toBeHidden();
});

test("if the app's code can't run in this browser, the page says so instead of hanging on \"Starting…\"", async ({ page }) =>
{
  // An older browser that can't parse the app's JavaScript: simulated by serving code with a syntax error.
  await page.route(/\/src\/main\.ts|\/assets\/(index|main)-[^/]*\.js/, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "const = ;" }));
  await setup(page);
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("This browser couldn't start Computer Query.");
  await expect(page.locator("main")).toBeHidden();
});

test("a supported browser never sees the message", async ({ page }) =>
{
  await setup(page);
  await page.goto("/");
  await modelReady(page);
  await expect(page.getByRole("alert")).toBeHidden();
  await expect(page.locator("main")).toBeVisible();
});
