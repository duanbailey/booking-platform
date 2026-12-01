# Manual browser and screen reader checks

What the automated suite can't check (T44, decided 2026-11-30). The end-to-end suite (`web/e2e`, `npm run e2e`) runs
every screen in Chrome and Edge, and in Playwright's Firefox and WebKit builds. It checks that each screen loads, has no
axe violations at WCAG 2.2 AA, and that Tab reaches every control with a visible focus indicator. It also covers a
reload keeping the login, focus moving to the heading after navigation, a keyboard-only booking, and no sideways
scrolling at 320 px. Playwright's WebKit is close to Safari but isn't Safari, its Firefox build is patched, and nothing
automated listens to a screen reader. This list covers those gaps.

Screens and wording are in [specs/09-ui.md](../specs/09-ui.md). Write findings into T44's entry in
[plan/tasks.md](../plan/tasks.md), or bring them to the next session.

## Setup

- Locally: the API (`dotnet run --project src/BookingPlatform.Api`, with `docker compose up -d --wait`), then in `web/`
  `npm run dev` and open https://localhost:5173. The certificate is self-signed, so accept the warning once. To test
  from an iPhone, run `npm run dev -- --host` and open `https://<this computer's LAN address>:5173`.
- Or the deployed app (the CloudFront address from `terraform -chdir=infra output -raw api_url`), once the dev
  environment is rebuilt.
- Accounts: sign up as a customer. For the admin screens, make an account an admin with the operator script (locally,
  from `src/BookingPlatform.Api/bin/Debug/net10.0` with `ASPNETCORE_ENVIRONMENT=Development`:
  `dotnet BookingPlatform.Api.dll admin grant <email>`; deployed, see [runbook.md](runbook.md), "Admin tasks"). As
  the admin, add an owner with an account you have signed up, then as that owner add yourself as staff.
- Versions: the last two of each browser (specs/07-nfr.md). Write down the versions you checked.

## Safari on macOS

1. **Login across a reload.** Log in, then reload. You should stay logged in, at the same page. Check both
   https://localhost:5173 and the deployed address. Playwright's WebKit didn't send the Secure refresh cookie to
   `http://localhost` (ADR 0013), which is why local development moved to HTTPS.
2. **Keyboard.** In Safari's settings, under Advanced, turn on "Press Tab to highlight each item" (or use Option+Tab).
   On each screen, Tab should reach every link, button and field in order, with a visible focus ring. Without the
   setting, Safari skips links, which is expected.
3. **Date and time fields.** On the slots page (From, To), on availability (weekly hours, date exceptions) and on time
   off: type and pick values with the keyboard and with Safari's pickers, then save.
4. **A booking end to end:** pick a slot, review, book, see the confirmation. Then cancel it from My bookings.

## Safari on iOS (iPhone)

1. Login across a reload, as above.
2. **Layout:** no sideways scrolling on any screen, and buttons big enough to tap. In particular check the slots page,
   weekly hours, and the owner's bookings list.
3. **Fields:** the date and time pickers on the slots page, availability and time off. Check that the page doesn't zoom
   in when a field gets focus.
4. A booking end to end, and cancelling it.
5. **VoiceOver** (Settings, Accessibility): run the screen reader checks below on the login, slots, booking review and
   My bookings screens.

## Firefox

1. **Weekly hours** (`/staff/{id}/availability`): Tab through every field to "Save weekly hours", change a time, and save.
   Playwright's Firefox build crashed on this page while being Tabbed through ("Page crashed", every attempt in one
   run). The other screens crashed it only now and then, and plain time fields didn't crash it at all. Check that
   real Firefox doesn't crash or hang here.
2. Time off, and the slots page's From and To: Tab through the date and time fields and save.
3. A booking end to end.

## Screen readers

NVDA (free) with Firefox or Chrome on Windows; VoiceOver with Safari on macOS and iOS. On each screen:

- **Navigating:** after following a link or finishing a step that changes page, the new page's heading is read
  (focus moves to it, T33).
- **Status messages are announced** (T44: the region is filled just after it appears). Check at least:
  - after saving: profile, business settings, weekly hours ("…weekly hours have been saved."), a service's staff,
    "There are no changes to save.";
  - after navigating with a message: removing a staff member ("Sam Ortiz has been removed." on the staff list),
    removing a service, adding an owner ("Cut & Dry has been created. … has been emailed."), a booking moved or
    cancelled;
  - the booking confirmation ("Your booking is confirmed. …").
- **Errors are announced** (role="alert"), e.g. a wrong password on login, and "That time was just taken" (R7).
- **Fields:** each field's label, hint and error are read together (e.g. sign up's "Confirm password" with "The
  passwords don't match."), and after a refused form, focus is on the first field in error.
- **Steps that appear in place:** the booking review ("Review your booking" is read), the cancel panel ("Cancel this
  booking? …"), the R6 confirmation list (time off, weekly hours, removing staff or a service: the intro and each
  booking are read), and the R4 rebook warning.
- **Lists and buttons make sense out of context:** slot buttons ("09:00-10:00 with Sam Ortiz"), "View" links on
  bookings, "Remove Monday, hours 1", "Resend invite to …".

## Zoom and text

In one desktop browser, on a few long screens (sign up, weekly hours, book for a customer, the slots page):

- **200% text** (WCAG 1.4.4): with the browser's text-only zoom at 200% (Firefox: View, Zoom, Zoom Text Only), all
  text stays readable and nothing is cut off or overlaps.
- **Text spacing** (WCAG 1.4.12): with line height 1.5, paragraph spacing 2x, letter spacing 0.12em and word spacing
  0.16em (a text-spacing bookmarklet or browser extension applies these), no text is cut off or overlaps.

The suite already checks that nothing scrolls sideways at 320 px on four screens (WCAG 1.4.10).

## Screens

Every screen in specs/09-ui.md "Routes". For each, do the keyboard pass (Tab order, focus ring, nothing unreachable,
no trap) and the screen reader pass above:

- Visitor: login, sign up, forgot password, reset password, accept invite, a page that doesn't exist.
- Customer: home, profile, change password, a business's page, slots, booking review, my bookings (upcoming and past),
  a booking, cancel, reschedule.
- Staff: your bookings, a booking's detail (history, cancel), reschedule, book for a customer, your availability,
  your time off.
- Owner: business settings (Copy link), time zone (with the R6 step), services (add, edit, remove), staff (add, a
  member's page, services, resend invite, remove), all bookings with the staff filter, a member's availability and
  time off.
- Admin: owners (Resend invite), add an owner.
