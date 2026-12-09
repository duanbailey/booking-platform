import { expect, test } from "@playwright/test";
import type { Role, SeedState } from "./env";
import { expectKeyboardReachable, expectNoAxeViolations, loaded, logIn, seed } from "./helpers";

// T44: every screen in specs/09-ui.md "Routes", in each browser of playwright.config.ts: it loads, axe finds no WCAG
// 2.2 A or AA violation in a real browser, and Tab reaches every control with a visible focus indicator and no trap.
// Screens that only appear after an action (review steps, confirm panels) are covered by the flows in flows.spec.ts
// and the manual checklist (docs/manual-checks.md).

interface Screen {
  /** Who opens it; null for a visitor. */
  role: Role | null;
  path: (s: SeedState) => string;
}

const screens: Record<string, Screen> = {
  login: { role: null, path: () => "/" },
  "sign up": { role: null, path: () => "/sign-up" },
  "forgot password": { role: null, path: () => "/forgot-password" },
  "reset password, no token": { role: null, path: () => "/reset-password" },
  "accept invite, no token": { role: null, path: () => "/accept-invite" },
  "not found": { role: null, path: () => "/no-such-page" },

  "customer home": { role: "customer", path: () => "/home" },
  profile: { role: "customer", path: () => "/profile" },
  "change password": { role: "customer", path: () => "/change-password" },
  "business page": { role: "customer", path: (s) => `/b/${s.businessId}` },
  slots: { role: "customer", path: (s) => `/b/${s.businessId}/services/${s.serviceId}` },
  "my bookings": { role: "customer", path: () => "/bookings" },
  "my past bookings": { role: "customer", path: () => "/bookings?view=past" },
  "booking detail": { role: "customer", path: (s) => `/bookings/${s.bookingId}` },
  reschedule: { role: "customer", path: (s) => `/bookings/${s.bookingId}/reschedule` },

  "owner home": { role: "owner", path: () => "/home" },
  "business settings": { role: "owner", path: () => "/business" },
  "time zone": { role: "owner", path: () => "/business/time-zone" },
  services: { role: "owner", path: () => "/business/services" },
  "add a service": { role: "owner", path: () => "/business/services/new" },
  "edit a service": { role: "owner", path: (s) => `/business/services/${s.serviceId}` },
  "staff list": { role: "owner", path: () => "/business/staff" },
  "staff member": { role: "owner", path: (s) => `/business/staff/${s.samStaffId}` },
  "all bookings": { role: "owner", path: (s) => `/manage/${s.businessId}/bookings` },
  "book for a customer": { role: "owner", path: (s) => `/manage/${s.businessId}/book` },
  "managed booking": { role: "owner", path: (s) => `/manage/bookings/${s.bookingId}` },
  "managed reschedule": { role: "owner", path: (s) => `/manage/bookings/${s.bookingId}/reschedule` },
  "member's availability": { role: "owner", path: (s) => `/staff/${s.samStaffId}/availability` },
  "member's time off": { role: "owner", path: (s) => `/staff/${s.samStaffId}/time-off` },

  "staff home": { role: "staff", path: () => "/home" },
  "your bookings": { role: "staff", path: (s) => `/manage/${s.businessId}/bookings` },
  "your availability": { role: "staff", path: (s) => `/staff/${s.samStaffId}/availability` },
  "your time off": { role: "staff", path: (s) => `/staff/${s.samStaffId}/time-off` },

  "admin home": { role: "admin", path: () => "/home" },
  owners: { role: "admin", path: () => "/admin/owners" },
  "add an owner": { role: "admin", path: () => "/admin/owners/new" },
};

for (const [name, screen] of Object.entries(screens)) {
  test(`${name}: loads, no axe violations, every control reachable by keyboard`, async ({ page }) => {
    if (screen.role) await logIn(page, screen.role);
    const path = screen.path(seed());
    await page.goto(path);
    await loaded(page);
    // Still on the screen asked for (not sent to login, e.g. by a refresh cookie the browser didn't send).
    expect(new URL(page.url()).pathname).toBe(new URL(path, "http://x").pathname);
    // Keyboard first: Playwright's Firefox can crash when a page is used after axe has run (found in T44).
    await expectKeyboardReachable(page);
    await expectNoAxeViolations(page);
  });
}

test("no horizontal scrolling at a phone's width", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await logIn(page, "owner");
  for (const path of [
    "/home",
    "/business",
    `/staff/${seed().samStaffId}/availability`,
    `/manage/${seed().businessId}/bookings`,
  ]) {
    await page.goto(path);
    await loaded(page);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `${path} scrolls sideways by ${overflow}px`).toBeLessThanOrEqual(0);
  }
});
