import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeViolations, loaded, localDate, logIn, seed } from "./helpers";

// T44: behaviour that needs a real browser, beyond each screen's first view (screens.spec.ts).

/** Presses Tab until the focused element's text matches, then returns (fails after 100 presses). */
async function tabTo(page: Page, text: RegExp): Promise<void> {
  for (let i = 0; i < 100; i++) {
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(() => document.activeElement?.textContent ?? "");
    if (text.test(focused)) return;
  }
  throw new Error(`Tab never reached ${text}`);
}

test("a reload keeps the user logged in (the Secure refresh cookie on http://localhost, ADR 0013)", async ({
  page,
}) => {
  await logIn(page, "customer");

  await page.reload();

  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/home");
});

test("focus moves to the page's heading after navigating (T33)", async ({ page }) => {
  await logIn(page, "customer");

  await page.getByRole("link", { name: "Profile" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "Profile" })).toBeFocused();
});

test("a customer books by keyboard alone", async ({ page }) => {
  await logIn(page, "customer");
  const { businessId, serviceId } = seed();
  // 10 to 12 days ahead: each run books a new slot, and none is inside the cancellation window, which would add the
  // R4 warning to later runs' reviews.
  await page.goto(`/b/${businessId}/services/${serviceId}?from=${localDate(10)}&to=${localDate(12)}`);
  await loaded(page);

  await tabTo(page, /with Sam Ortiz/);
  await page.keyboard.press("Enter");

  await expect(page.getByRole("heading", { name: "Review your booking" })).toBeFocused();
  await tabTo(page, /^Book$/);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toHaveText("Your booking is confirmed. A confirmation email is on its way.");
});

// Ends after axe: Playwright's Firefox can crash when a page is used after axe has run (found in T44).
test("the booking review step has no axe violations", async ({ page }) => {
  await logIn(page, "customer");
  const { businessId, serviceId } = seed();
  await page.goto(`/b/${businessId}/services/${serviceId}?from=${localDate(10)}&to=${localDate(12)}`);
  await loaded(page);
  await page
    .getByRole("button", { name: /with Sam Ortiz/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { name: "Review your booking" })).toBeFocused();

  await expectNoAxeViolations(page);
});

test("a saved message is shown in a status region (filled after the region appears, T44)", async ({ page }) => {
  await logIn(page, "customer");
  await page.goto("/profile");
  await loaded(page);

  await page.getByRole("button", { name: "Save" }).click();

  await expect(page.getByRole("status")).toHaveText("Your profile has been saved.");
});
