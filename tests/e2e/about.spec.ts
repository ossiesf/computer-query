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
