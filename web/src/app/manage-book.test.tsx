import { render, screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "../test/axe";
import { always, apiError, json } from "../test/api";
import { booking, customerApi, haircut, NOW, ownerApi, page, staffApi } from "../test/world";
import { routes } from "./routes";
import { findStatus } from "../test/status";

// T41: stories "Staff or owner books on behalf of a customer" and "Owner or staff overrides the minimum notice period"
// (createBooking with customerEmail and overrideMinimumNotice, listSlots with ignoreMinimumNotice); R3, R4, R7, R8.
// Screens and wording in specs/09-ui.md "Book for a customer".

const SERVICES = "GET /v1/businesses/b1/services?limit=200";
const SERVICE = "GET /v1/services/svc1";
const ALL_SLOTS = "GET /v1/services/svc1/slots?from=2026-11-30&to=2026-12-06";
const SAM_SLOTS = `${ALL_SLOTS}&staffId=s2`;
const BOOK = "POST /v1/bookings";
const DETAIL = "GET /v1/bookings/bk9";

const detail = {
  ...haircut,
  removedAt: null,
  staff: [
    { staffId: "s1", name: "Olive Owner" },
    { staffId: "s2", name: "Sam Staff" },
  ],
};
const samSlot = { staffId: "s2", startUtc: "2026-12-01T15:00:00Z", endUtc: "2026-12-01T16:00:00Z" };
const SAM_TIME = "Tuesday 1 December 2026, 10:00-11:00 America/New_York (UTC-05:00)";
const oliveSlot = { staffId: "s1", startUtc: "2026-12-02T15:00:00Z", endUtc: "2026-12-02T16:00:00Z" };
const slots = (...list: object[]) => json(200, { businessTimeZone: "America/New_York", slots: list });
const made = booking("bk9", samSlot.startUtc, samSlot.endUtc, { staffId: "s2" });

function renderApp(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const view = render(<RouterProvider router={router} />);
  const url = () => router.state.location.pathname + router.state.location.search;
  return { router, url, ...view };
}

const world = {
  [SERVICES]: [always(() => page([haircut]))],
  [SERVICE]: [always(() => json(200, detail))],
  [DETAIL]: [always(() => json(200, made))],
  "GET /v1/bookings/bk9/history?limit=50": [always(() => page([]))],
};

/** The owner booking for a customer, with every staff member's slots, and `extra`. */
function asOwner(extra: Parameters<typeof ownerApi>[0] = {}) {
  return ownerApi({ ...world, [ALL_SLOTS]: [always(() => slots(samSlot, oliveSlot))], ...extra });
}

/** Sam (staff s2) booking for a customer, with their own slots, and `extra`. */
function asSam(extra: Parameters<typeof staffApi>[0] = {}) {
  return staffApi({ ...world, [SAM_SLOTS]: [always(() => slots(samSlot))], ...extra });
}

async function chooseHaircut(user: UserEvent) {
  await user.selectOptions(await screen.findByLabelText("Service"), "Haircut");
  await user.click(screen.getByRole("button", { name: "Show times" }));
}

async function pickSamsSlot(user: UserEvent, email = "cara@example.test") {
  await chooseHaircut(user);
  if (email) await user.type(await screen.findByLabelText("Customer email"), email);
  await user.click(await screen.findByRole("button", { name: /^10:00-11:00 with Sam Staff/ }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("booking for a customer", () => {
  it("lets the owner book any staff member's slot for a customer, then shows the booking", async () => {
    const api = asOwner({ [BOOK]: [json(201, made)] });
    const { url } = renderApp("/manage/b1/book");
    const user = userEvent.setup();

    expect(await screen.findByRole("heading", { level: 1, name: "Book for a customer" })).toBeInTheDocument();
    await chooseHaircut(user);
    expect(await screen.findByLabelText("Staff")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Customer email"), "cara@example.test");
    await user.click(screen.getByRole("button", { name: /^10:00-11:00 with Sam Staff/ }));

    const review = screen.getByRole("region", { name: "Review the booking" });
    expect(review).toHaveTextContent("Haircut with Sam Staff for cara@example.test");
    expect(review).toHaveTextContent(`When: ${SAM_TIME}`);
    expect(review).toHaveTextContent("Duration: 1 hour");
    expect(review).not.toHaveTextContent("inside the minimum notice");
    await user.click(within(review).getByRole("button", { name: "Book for customer" }));

    expect(await findStatus()).toHaveTextContent(
      "The booking has been made. A confirmation email is on its way to the customer.",
    );
    expect(url()).toBe("/manage/bookings/bk9");
    const call = api.calls(BOOK)[0]!;
    expect(call.body).toEqual({
      serviceId: "svc1",
      staffId: "s2",
      startUtc: samSlot.startUtc,
      customerEmail: "cara@example.test",
    });
    expect(call.headers.get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("shows a staff member only their own slots", async () => {
    const api = asSam({ [BOOK]: [json(201, made)] });
    renderApp("/manage/b1/book");
    const user = userEvent.setup();

    await pickSamsSlot(user);
    expect(screen.queryByLabelText("Staff")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Book for customer" }));

    await findStatus();
    expect(api.calls(SAM_SLOTS).length).toBeGreaterThan(0);
    expect(api.calls(ALL_SLOTS)).toHaveLength(0);
    expect(api.calls(BOOK)[0]!.body).toMatchObject({ staffId: "s2" });
  });

  it("says a staff member doesn't perform a service, without loading slots", async () => {
    const api = asSam({
      [SERVICE]: [always(() => json(200, { ...detail, staff: [{ staffId: "s1", name: "Olive Owner" }] }))],
    });
    renderApp("/manage/b1/book");
    const user = userEvent.setup();

    await chooseHaircut(user);

    expect(await screen.findByText("You don't perform Haircut.")).toBeInTheDocument();
    expect(api.calls(SAM_SLOTS)).toHaveLength(0);
  });

  it("asks for the customer's email before reviewing", async () => {
    const api = asOwner();
    renderApp("/manage/b1/book");
    const user = userEvent.setup();

    await pickSamsSlot(user, "");

    const email = screen.getByLabelText("Customer email");
    expect(email).toHaveAccessibleDescription("Enter the customer's email.");
    await vi.waitFor(() => expect(email).toHaveFocus());
    expect(screen.queryByRole("region", { name: "Review the booking" })).not.toBeInTheDocument();
    expect(api.calls(BOOK)).toHaveLength(0);
  });

  it("says when there's no account with the email, next to it", async () => {
    asOwner({ [BOOK]: [apiError(422, "CustomerNotFound")] });
    renderApp("/manage/b1/book");
    const user = userEvent.setup();

    await pickSamsSlot(user, "nobody@example.test");
    await user.click(screen.getByRole("button", { name: "Book for customer" }));

    const email = await screen.findByLabelText("Customer email");
    await vi.waitFor(() =>
      expect(email).toHaveAccessibleDescription(
        "There's no account with that email. Ask the customer to sign up first.",
      ),
    );
    expect(email).toHaveValue("nobody@example.test");
    await vi.waitFor(() => expect(email).toHaveFocus()); // moved in an effect after the message (flaked in CI, 2026-11-30)
  });

  it("says when the email is the user's own, next to it", async () => {
    asOwner({ [BOOK]: [apiError(403, "Forbidden")] });
    renderApp("/manage/b1/book");
    const user = userEvent.setup();

    await pickSamsSlot(user, "Olive@Example.test");
    await user.click(screen.getByRole("button", { name: "Book for customer" }));

    await vi.waitFor(() =>
      expect(screen.getByLabelText("Customer email")).toHaveAccessibleDescription(
        "That's your own email. To book for yourself, use your business page.",
      ),
    );
  });

  it("shows the API's problem with the email next to it", async () => {
    asOwner({
      [BOOK]: [apiError(400, "ValidationFailed", { fields: { customerEmail: "Must be an email address." } })],
    });
    renderApp("/manage/b1/book");
    const user = userEvent.setup();

    await pickSamsSlot(user, "not-an-email");
    await user.click(screen.getByRole("button", { name: "Book for customer" }));

    await vi.waitFor(() =>
      expect(screen.getByLabelText("Customer email")).toHaveAccessibleDescription("Must be an email address."),
    );
  });

  it("shows the API's message in the review for a staff member not assigned to the service", async () => {
    asOwner({ [BOOK]: [apiError(422, "StaffNotAssignedToService", {}, "Sam Staff doesn't perform this service.")] });
    renderApp("/manage/b1/book");
    const user = userEvent.setup();

    await pickSamsSlot(user);
    await user.click(screen.getByRole("button", { name: "Book for customer" }));

    const review = screen.getByRole("region", { name: "Review the booking" });
    expect(await within(review).findByRole("alert")).toHaveTextContent("Sam Staff doesn't perform this service.");
  });

  it("asks for a service when none is chosen", async () => {
    const api = asOwner();
    renderApp("/manage/b1/book");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Show times" }));

    await vi.waitFor(() => expect(screen.getByLabelText("Service")).toHaveAccessibleDescription("Choose a service."));
    expect(api.calls(ALL_SLOTS)).toHaveLength(0);
  });

  it("R3: includes times inside the minimum notice on request and books with the override", async () => {
    const withNotice = `${ALL_SLOTS}&ignoreMinimumNotice=true`;
    const soon = { staffId: "s2", startUtc: "2026-11-30T13:00:00Z", endUtc: "2026-11-30T14:00:00Z" };
    const api = asOwner({ [withNotice]: [always(() => slots(soon))], [BOOK]: [json(201, made)] });
    const { url } = renderApp("/manage/b1/book");
    const user = userEvent.setup();

    await user.selectOptions(await screen.findByLabelText("Service"), "Haircut");
    await user.click(screen.getByLabelText("Include times inside the minimum notice (2 hours)"));
    await user.click(screen.getByRole("button", { name: "Show times" }));
    expect(url()).toBe("/manage/b1/book?service=svc1&notice=1");
    expect(await screen.findByRole("link", { name: "Later" })).toHaveAttribute(
      "href",
      "/manage/b1/book?service=svc1&notice=1&from=2026-12-07&to=2026-12-13",
    );
    await user.type(await screen.findByLabelText("Customer email"), "cara@example.test");
    await user.click(await screen.findByRole("button", { name: /^08:00-09:00 with Sam Staff/ }));
    expect(screen.getByRole("region", { name: "Review the booking" })).toHaveTextContent(
      "This is inside the minimum notice (2 hours); the override will be recorded.",
    );
    await user.click(screen.getByRole("button", { name: "Book for customer" }));

    await findStatus();
    expect(api.calls(BOOK)[0]!.body).toMatchObject({ startUtc: soon.startUtc, overrideMinimumNotice: true });
  });

  it("R3: says nothing about the override for a slot outside the notice, even with the option on", async () => {
    asOwner({ [`${ALL_SLOTS}&ignoreMinimumNotice=true`]: [always(() => slots(samSlot))] });
    renderApp("/manage/b1/book?service=svc1&notice=1");
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText("Customer email"), "cara@example.test");
    await user.click(await screen.findByRole("button", { name: /^10:00-11:00 with Sam Staff/ }));

    expect(screen.getByRole("region", { name: "Review the booking" })).not.toHaveTextContent(
      "inside the minimum notice",
    );
  });

  it("R3: goes back to the slots saying how much notice is needed", async () => {
    asOwner({ [BOOK]: [apiError(422, "MinimumNotice", { minNoticeMinutes: 120 })] });
    renderApp("/manage/b1/book");
    const user = userEvent.setup();

    await pickSamsSlot(user);
    await user.click(screen.getByRole("button", { name: "Book for customer" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That time is too soon to book. Cut & Dry needs at least 2 hours' notice.",
    );
    expect(screen.getByRole("button", { name: /^10:00-11:00 with Sam Staff/ })).toBeInTheDocument();
  });

  it("R4: warns that the customer's bookings inside the window still stand, and books anyway on request", async () => {
    const standing = {
      bookingId: "bk5",
      staffId: "s1",
      startUtc: "2026-11-30T19:00:00Z",
      endUtc: "2026-11-30T20:00:00Z",
    };
    const api = asOwner({
      [BOOK]: [apiError(409, "ConfirmationRequired", { affectedBookings: [standing] }), json(201, made)],
    });
    renderApp("/manage/b1/book");
    const user = userEvent.setup();
    await pickSamsSlot(user);
    await user.click(screen.getByRole("button", { name: "Book for customer" }));

    const review = await screen.findByRole("region", { name: "Review the booking" });
    expect(
      await within(review).findByText(
        "cara@example.test already has a booking with Cut & Dry that is too close to " +
          "cancel online. It still stands if you book this one:",
      ),
    ).toBeInTheDocument();
    expect(within(review).getByRole("listitem")).toHaveTextContent(
      "Monday 30 November 2026, 14:00-15:00 America/New_York (UTC-05:00) with Olive Owner",
    );
    await user.click(within(review).getByRole("button", { name: "Book anyway" }));

    await findStatus();
    const [first, second] = api.calls(BOOK);
    expect(second!.body).toMatchObject({
      customerEmail: "cara@example.test",
      confirm: { affectedBookingIds: ["bk5"] },
    });
    expect(second!.headers.get("Idempotency-Key")).toBe(first!.headers.get("Idempotency-Key"));
  });

  it("R4: words the warning for several bookings", async () => {
    const one = { bookingId: "bk5", staffId: "s1", startUtc: "2026-11-30T19:00:00Z", endUtc: "2026-11-30T20:00:00Z" };
    const two = { ...one, bookingId: "bk6", startUtc: "2026-12-01T10:00:00Z", endUtc: "2026-12-01T11:00:00Z" };
    asOwner({ [BOOK]: [apiError(409, "ConfirmationRequired", { affectedBookings: [one, two] })] });
    renderApp("/manage/b1/book");
    const user = userEvent.setup();
    await pickSamsSlot(user);
    await user.click(screen.getByRole("button", { name: "Book for customer" }));

    expect(
      await screen.findByText(
        "cara@example.test already has bookings with Cut & Dry that are too close to cancel " +
          "online. They still stand if you book this one:",
      ),
    ).toBeInTheDocument();
  });

  it("goes back to the slots on Choose another time", async () => {
    asOwner();
    renderApp("/manage/b1/book");
    const user = userEvent.setup();
    await pickSamsSlot(user);

    await user.click(screen.getByRole("button", { name: "Choose another time" }));

    expect(screen.queryByRole("region", { name: "Review the booking" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Customer email")).toHaveValue("cara@example.test");
  });

  it("is the not-found page for a customer", async () => {
    customerApi();
    renderApp("/manage/b1/book");

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't find what you were looking for.");
  });
});

describe("booking for a customer, accessibility", () => {
  it("has no violations, with the slots and then the review shown", async () => {
    asOwner();
    const { container } = renderApp("/manage/b1/book");
    const user = userEvent.setup();
    await chooseHaircut(user);
    await screen.findByLabelText("Customer email");
    await expectNoAxeViolations(container);

    await user.type(screen.getByLabelText("Customer email"), "cara@example.test");
    await user.click(screen.getByRole("button", { name: /^10:00-11:00 with Sam Staff/ }));
    await expectNoAxeViolations(container);
  });
});
