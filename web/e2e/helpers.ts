import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PASSWORD, USERS, type Role, type SeedState } from "./env";

/** The IDs seeding saved (e2e/global-setup.ts). */
export function seed(): SeedState {
  return JSON.parse(readFileSync(fileURLToPath(new URL("./.state.json", import.meta.url)), "utf8")) as SeedState;
}

/** Logs in through the login screen and waits for home. A fresh login per test: refresh tokens rotate (ADR 0010). */
export async function logIn(page: Page, role: Role): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Email").fill(USERS[role].email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
}

/** The business's local date (America/New_York), `days` from today, as YYYY-MM-DD. */
export function localDate(days: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(
    new Date(Date.now() + days * 86_400_000),
  );
}

/** Waits until a screen has loaded: its heading is shown and nothing is still loading. */
export async function loaded(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText("Loading…", { exact: true })).toHaveCount(0);
}

/** No WCAG 2.2 A or AA violations axe can find (specs/07-nfr.md). */
export async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const found = results.violations.map(
    (v) => `${v.id} (${v.impact}): ${v.help}\n  ${v.nodes.map((n) => n.target.join(" ")).join("\n  ")}`,
  );
  expect(found, found.join("\n")).toEqual([]);
}

interface Stop {
  name: string;
  focusVisible: boolean;
}

/**
 * Presses Tab from the top of the page until focus leaves the page or comes back to where it started, and checks that
 * every visible control was reached, each with a visible focus indicator, with no trap (WCAG 2.1.1, 2.1.2, 2.4.7).
 */
export async function expectKeyboardReachable(page: Page): Promise<void> {
  // Safari (WebKit) skips links on Tab unless "Press Tab to highlight each item" is on (Option+Tab on a Mac), so
  // links aren't required there; docs/manual-checks.md covers them in real Safari with that setting.
  const webkit = page.context().browser()?.browserType().name() === "webkit";
  // An in-page focus listener records each new stop, so the Tabs need few round trips to the browser (one per Tab
  // made Playwright's Firefox crash more often). A date or time field takes a Tab per part (day, month, year) without
  // a new focus event. The walk ends when focus comes back to a control already reached, or leaves the page.
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    document.querySelectorAll("[data-e2e-reached]").forEach((el) => el.removeAttribute("data-e2e-reached"));
    const walk = { stops: [] as { name: string; focusVisible: boolean }[], ended: false };
    (window as unknown as { e2eWalk: typeof walk }).e2eWalk = walk;
    document.addEventListener("focusin", (event) => {
      const el = event.target as HTMLElement;
      if (walk.ended) return;
      if (el.hasAttribute("data-e2e-reached")) {
        walk.ended = true;
        return;
      }
      el.setAttribute("data-e2e-reached", "");
      const style = getComputedStyle(el);
      const outline = style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0;
      const label = el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "";
      walk.stops.push({
        name: `${el.tagName.toLowerCase()} "${label.slice(0, 40)}"`,
        focusVisible: outline || style.boxShadow !== "none",
      });
    });
    document.addEventListener("focusout", (event) => {
      if ((event as FocusEvent).relatedTarget === null && walk.stops.length > 0) walk.ended = true;
    });
  });
  let ended = false;
  for (let batch = 0; batch < 60 && !ended; batch++) {
    for (let i = 0; i < 10; i++) await page.keyboard.press("Tab");
    // Nothing focusable at all: focus never arrives, so ten Tabs leave it on the body.
    ended = await page.evaluate(() => {
      const walk = (window as unknown as { e2eWalk: { ended: boolean; stops: unknown[] } }).e2eWalk;
      return (
        walk.ended ||
        (walk.stops.length === 0 && (document.activeElement === document.body || document.activeElement === null))
      );
    });
  }
  const stops = await page.evaluate(() => (window as unknown as { e2eWalk: { stops: Stop[] } }).e2eWalk.stops);
  if (!ended)
    throw new Error(
      `Focus never left the page or came back after 600 Tabs: ${stops
        .slice(-5)
        .map((s) => s.name)
        .join(", ")}`,
    );
  const unreached = await page.evaluate((skipLinks) => {
    const selector =
      (skipLinks ? "" : "a[href], ") +
      'button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), ' +
      'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return (
      [...document.querySelectorAll<HTMLElement>(selector)]
        .filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden")
        // Radio groups take one Tab stop: a group counts as reached when any of its radios was.
        .filter(
          (el) =>
            !(
              el instanceof HTMLInputElement &&
              el.type === "radio" &&
              document.querySelector(`input[type="radio"][name="${el.name}"][data-e2e-reached]`)
            ),
        )
        .filter((el) => !el.hasAttribute("data-e2e-reached"))
        .map(
          (el) =>
            `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)}"`,
        )
    );
  }, webkit);
  expect(unreached, `Not reached by Tab (${unreached.length}): ${unreached.slice(0, 10).join(", ")}`).toEqual([]);
  const invisible = stops.filter((s) => !s.focusVisible).map((s) => s.name);
  expect(invisible, `No visible focus indicator: ${invisible.join(", ")}`).toEqual([]);
}
