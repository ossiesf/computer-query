import { existsSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { setup } from "./helpers";

test("the About page describes the app and its author, with working contact links", async ({ page }) =>
{
  await page.goto("/about.html");
  await expect(page.getByRole("heading", { name: "Computer Query" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Who made it" })).toBeVisible();
  await expect(page.locator("body")).toContainText("Ossie Finnegan");

  const contact = page.locator(".contact");

  await expect(contact.getByRole("link", { name: "LinkedIn" })).toHaveAttribute("href", "https://www.linkedin.com/in/theconstantvariable");
  await expect(contact.getByRole("link", { name: "GitHub" })).toHaveAttribute("href", "https://github.com/ossiesf");
  await expect(contact.getByRole("link", { name: "ossie.finnegan.sf@gmail.com" })).toHaveAttribute("href", /^mailto:ossie\.finnegan\.sf@gmail\.com/);
  await expect(contact.getByRole("link", { name: /Report a problem/ })).toHaveAttribute("href", "https://github.com/ossiesf/computer-query/issues");

  // Outside links open in a new tab, without giving that tab access to this page.
  for (const link of await page.locator("a[target=_blank]").all()) await expect(link).toHaveAttribute("rel", /noopener/);
});

test("every page links to About, and About links back", async ({ page }) =>
{
  await setup(page);
  await page.goto("/");
  await page.getByRole("link", { name: "About" }).click();
  await expect(page).toHaveURL(/about\.html$/);

  for (const name of ["Compare", "Network"])
  {
    await page.getByRole("link", { name, exact: true }).click();
    await page.getByRole("link", { name: "About" }).click();
    await expect(page).toHaveURL(/about\.html$/);
  }

  await page.getByRole("link", { name: "← Chat" }).click();
  await expect(page.locator("#input")).toBeVisible();
});

test("every page's header has a Feedback link that opens the GitHub form in a new tab", async ({ page }) =>
{
  await setup(page);

  for (const path of ["/", "/compare.html", "/network.html", "/about.html"])
  {
    await page.goto(path);

    const link = page.locator("header").getByRole("link", { name: "Feedback" });

    await expect(link, path).toBeVisible();
    await expect(link, path).toHaveAttribute("href", "https://github.com/ossiesf/computer-query/issues/new?template=feedback.yml");
    await expect(link, path).toHaveAttribute("target", "_blank");
    await expect(link, path).toHaveAttribute("rel", "noopener");
  }

  // GitHub ignores a template name it doesn't know, so a renamed file would break the link without an error.
  expect(existsSync(".github/ISSUE_TEMPLATE/feedback.yml")).toBe(true);
});

test("the chat's header stays on two rows on a laptop: page links beside the title, model menu and buttons below", async ({ page }) =>
{
  await setup(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/");

  const top = async (selector: string) => (await page.locator(selector).boundingBox())!.y;

  await expect(page.locator("#modelPicker")).toBeVisible();
  expect(Math.abs(await top("#settingsButton") - await top("#modelPicker"))).toBeLessThan(5);
  expect(await top("header nav")).toBeLessThan(await top("#modelPicker"));
});
