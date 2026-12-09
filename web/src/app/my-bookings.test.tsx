import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "../test/axe";
import { always, apiError, json, me, mockApi, token } from "../test/api";
import { booking, business, customerApi, KEYS, NOW, page } from "../test/world";
import { routes } from "./routes";
import { findStatus } from "../test/status";

// T37: the customer's bookings. Story "Customer cancels or reschedules, subject to the cancellation window"
// (specs/02-requirements.md); R2, R4 (actions not offered inside the window, inclusive of exactly N hours before),
// R5 (a failed reschedule keeps the original slot), R7; screens and wording in specs/09-ui.md.

const at = encodeURIComponent("2026-11-30T12:00:00.000Z");
const UPCOMING = `GET /v1/me/bookings?from=${at}&limit=50`;
const PAST = `GET /v1/me/bookings?to=${at}&limit=50`;
const DETAIL = "GET /v1/bookings/bk1";
const CANCEL = "POST /v1/bookings/bk1/cancel";
const RESCHEDULE = "POST /v1/bookings/bk1/reschedule";
const STAFF_SLOTS = "GET /v1/services/svc1/slots?from=2026-11-30&to=2026-12-06&staffId=s1";

// Wednesday 2 December 2026, 10:00-11:00 in New York: well outside the 24-hour window.
const later = booking("bk1", "2026-12-02T15:00:00Z", "2026-12-02T16:00:00Z");
// Monday 30 November 2026, 14:00-15:00 in New York: 7 hours away, inside the window.
const soon = booking("bk1", "2026-11-30T19:00:00Z", "2026-11-30T20:00:00Z");
// Exactly 24 hours away: cancelling is still allowed (R4, inclusive).
const edge = booking("bk1", "2026-12-01T12:00:00Z", "2026-12-01T13:00:00Z");
const cancelledByBusiness = booking("bk2", "2026-12-03T15:00:00Z", "2026-12-03T16:00:00Z", {
  status: "Cancelled",
  cancelledAt: "2026-11-29T10:00:00Z",
  cancellationReason: "TimeOff",
});
const cancelledByMe = booking("bk3", "2026-12-04T15:00:00Z", "2026-12-04T16:00:00Z", {
  status: "Cancelled",
  cancelledAt: "2026-11-29T10:00:00Z",
  cancellationReason: "CustomerCancelled",
});
const oldWhen = "Wednesday 2 December 2026, 10:00-11:00 America/New_York (UTC-05:00)";

function renderApp(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const view = render(<RouterProvider router={router} />);
  const url = () => router.state.location.pathname + router.state.location.search;
  return { router, url, ...view };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("my bookings", () => {
  it("is reached from the header and lists upcoming bookings, marking cancelled ones", async () => {
    customerApi({ [UPCOMING]: [always(() => page([later, cancelledByBusiness, cancelledByMe]))] });
    const { url } = renderApp("/home");
    const user = userEvent.setup();

    await user.click(within(await screen.findByRole("banner")).getByRole("link", { name: "My bookings" }));

    expect(await screen.findByRole("heading", { level: 1, name: "My bookings" })).toBeInTheDocument();
    expect(url()).toBe("/bookings");
    const [first, second, third] = screen.getAllByRole("listitem");
    expect(first).toHaveTextContent("Haircut with Olive Owner at Cut & Dry");
    expect(first).toHaveTextContent(`When: ${oldWhen}`);
    expect(within(first!).getByRole("link", { name: "Cut & Dry" })).toHaveAttribute("href", "/b/b1");
    expect(within(first!).getByRole("link", { name: /^View/ })).toHaveAttribute("href", "/bookings/bk1");
    expect(first).not.toHaveTextContent("Cancelled");
    expect(second).toHaveTextContent("Cancelled by Cut & Dry");
    expect(third).toHaveTextContent("Cancelled by you");
  });

  it("R2: shows the customer's own time when their zone differs", async () => {
    customerApi({ [UPCOMING]: [always(() => page([later]))] }, "Europe/London");
    renderApp("/bookings");

    expect(await screen.findByRole("listitem")).toHaveTextContent(
      "Your time: Wednesday 2 December 2026, 15:00-16:00 Europe/London (UTC+00:00)",
    );
  });

  it("shows more bookings on request", async () => {
    const next = booking("bk4", "2026-12-05T15:00:00Z", "2026-12-05T16:00:00Z");
    const api = customerApi({
      [UPCOMING]: [always(() => page([later], "c2"))],
      [`${UPCOMING}&cursor=c2`]: [page([next])],
    });
    renderApp("/bookings");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Show more" }));

    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2));
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
    expect(api.calls(KEYS.BUSINESS)).toHaveLength(1); // names already read aren't read again
  });

  it("switches to past bookings", async () => {
    customerApi({ [UPCOMING]: [always(() => page([later]))], [PAST]: [always(() => page([]))] });
    const { url } = renderApp("/bookings");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("link", { name: "Past bookings" }));

    expect(await screen.findByText("You have no past bookings.")).toBeInTheDocument();
    expect(url()).toBe("/bookings?view=past");
    expect(screen.getByRole("link", { name: "Upcoming bookings" })).toHaveAttribute("href", "/bookings");
  });

  it("says when there are no upcoming bookings", async () => {
    customerApi({ [UPCOMING]: [always(() => page([]))] });
    renderApp("/bookings");

    expect(await screen.findByText("You have no upcoming bookings.")).toBeInTheDocument();
  });

  it("isn't offered to an admin, who isn't a customer", async () => {
    mockApi({ [KEYS.REFRESH]: [token("a1")], [KEYS.ME]: [me({ admin: true })] });
    renderApp("/home");

    await screen.findByRole("heading", { level: 2, name: "Admin" });
    expect(screen.queryByRole("link", { name: "My bookings" })).not.toBeInTheDocument();
  });

  it("has no accessibility violations", async () => {
    customerApi({ [UPCOMING]: [always(() => page([later, cancelledByBusiness], "c2"))] }, "Europe/London");
    const { container } = renderApp("/bookings");
    await screen.findAllByRole("listitem");

    await expectNoAxeViolations(container);
  });
});

describe("booking detail and cancel", () => {
  it("cancels after asking first, outside the window", async () => {
    const api = customerApi({
      [DETAIL]: [
        json(200, later),
        always(() => json(200, { ...later, status: "Cancelled", cancellationReason: "CustomerCancelled" })),
      ],
      [CANCEL]: [json(200, { ...later, status: "Cancelled", cancellationReason: "CustomerCancelled" })],
    });
    renderApp("/bookings/bk1");
    const user = userEvent.setup();

    expect(await screen.findByRole("heading", { level: 1, name: "Haircut" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Cut & Dry" })).toHaveAttribute("href", "/b/b1");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    const confirm = screen.getByRole("region", { name: "Cancel this booking?" });
    expect(confirm).toHaveTextContent(`Haircut with Olive Owner, ${oldWhen}. This can't be undone.`);
    expect(api.calls(CANCEL)).toHaveLength(0);
    await user.click(within(confirm).getByRole("button", { name: "Cancel booking" }));

    expect(await findStatus()).toHaveTextContent("Your booking has been cancelled.");
    expect(await screen.findByText("Cancelled by you")).toBeInTheDocument();
    expect(api.calls(CANCEL)[0]!.headers.get("Authorization")).toBe("Bearer a1");
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
  });

  it("keeps the booking when the customer changes their mind", async () => {
    const api = customerApi({ [DETAIL]: [always(() => json(200, later))] });
    renderApp("/bookings/bk1");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Keep booking" }));

    expect(screen.queryByRole("region", { name: "Cancel this booking?" })).not.toBeInTheDocument();
    expect(api.calls(CANCEL)).toHaveLength(0);
  });

  it("R4: inside the window, offers neither action and says why, pointing to a new booking", async () => {
    customerApi({ [DETAIL]: [always(() => json(200, soon))] });
    renderApp("/bookings/bk1");

    const message = await screen.findByText(/This booking starts within 24 hours/);
    expect(message).toHaveTextContent(
      "This booking starts within 24 hours, so it can no longer be cancelled or rescheduled online. " +
        "To cancel it, contact Cut & Dry. To change the time, book a new one.",
    );
    expect(within(message).getByRole("link", { name: "book a new one" })).toHaveAttribute(
      "href",
      "/b/b1/services/svc1",
    );
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Reschedule" })).not.toBeInTheDocument();
  });

  it("R4: still offers both exactly N hours before the start", async () => {
    customerApi({ [DETAIL]: [always(() => json(200, edge))] });
    renderApp("/bookings/bk1");

    expect(await screen.findByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Reschedule" })).toHaveAttribute("href", "/bookings/bk1/reschedule");
  });

  it("R4: explains CancellationWindowPassed when the window closed meanwhile", async () => {
    customerApi({ [DETAIL]: [always(() => json(200, later))], [CANCEL]: [apiError(422, "CancellationWindowPassed")] });
    renderApp("/bookings/bk1");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Cancel booking" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This booking starts within 24 hours, so it can no longer be cancelled or rescheduled online.",
    );
  });

  it("says when the booking was already cancelled meanwhile", async () => {
    customerApi({ [DETAIL]: [always(() => json(200, later))], [CANCEL]: [apiError(422, "BookingCancelled")] });
    renderApp("/bookings/bk1");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Cancel booking" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("This booking has already been cancelled.");
  });

  it("shows a cancelled booking without actions", async () => {
    customerApi({ "GET /v1/bookings/bk2": [always(() => json(200, cancelledByBusiness))] });
    renderApp("/bookings/bk2");

    expect(await screen.findByText("Cancelled by Cut & Dry")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Reschedule" })).not.toBeInTheDocument();
  });

  it("has no accessibility violations, with the confirmation open", async () => {
    customerApi({ [DETAIL]: [always(() => json(200, later))] }, "Europe/London");
    const { container } = renderApp("/bookings/bk1");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    await expectNoAxeViolations(container);
  });
});

describe("reschedule", () => {
  const newSlot = { staffId: "s1", startUtc: "2026-12-03T15:00:00Z", endUtc: "2026-12-03T16:00:00Z" };
  const newWhen = "Thursday 3 December 2026, 10:00-11:00 America/New_York (UTC-05:00)";
  const slotsAnswer = always(() => json(200, { businessTimeZone: "America/New_York", slots: [newSlot] }));

  async function pickAndMove() {
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /10:00-11:00 with Olive Owner/ }));
    const review = await screen.findByRole("region", { name: "Move your booking?" });
    expect(review).toHaveTextContent(`Move your booking from ${oldWhen} to ${newWhen}?`);
    await user.click(within(review).getByRole("button", { name: "Move booking" }));
    return user;
  }

  it("moves the booking to a new slot with the same staff member, after asking", async () => {
    const moved = { ...later, ...newSlot };
    const api = customerApi({
      [DETAIL]: [json(200, later), json(200, later), always(() => json(200, moved))],
      [STAFF_SLOTS]: [slotsAnswer],
      [RESCHEDULE]: [json(200, moved)],
    });
    const { url } = renderApp("/bookings/bk1");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("link", { name: "Reschedule" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Reschedule Haircut" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Staff")).not.toBeInTheDocument();
    await pickAndMove();

    expect(await findStatus()).toHaveTextContent("Your booking has been moved.");
    expect(url()).toBe("/bookings/bk1");
    expect(screen.getByText(`When: ${newWhen}`)).toBeInTheDocument();
    expect(api.calls(RESCHEDULE)[0]!.body).toEqual({ startUtc: "2026-12-03T15:00:00Z" });
  });

  it.each([
    [
      "R7: SlotConflict",
      apiError(409, "SlotConflict", { staffId: "s1", startUtc: newSlot.startUtc, endUtc: newSlot.endUtc }),
      "Sorry, that time was just taken: 10:00-11:00 with Olive Owner on Thursday 3 December 2026. Please choose another time.",
    ],
    [
      "R3: MinimumNotice",
      apiError(422, "MinimumNotice", { minNoticeMinutes: 120 }),
      "That time is too soon to book. Cut & Dry needs at least 2 hours' notice.",
    ],
    [
      "R8: SlotUnavailable",
      apiError(422, "SlotUnavailable"),
      "That time is no longer available. Please choose another time.",
    ],
  ])("R5 %s: says why, that the booking keeps its slot, and reloads the slots", async (_name, refusal, message) => {
    const api = customerApi({
      [DETAIL]: [always(() => json(200, later))],
      [STAFF_SLOTS]: [slotsAnswer],
      [RESCHEDULE]: [refusal],
    });
    renderApp("/bookings/bk1/reschedule");

    await pickAndMove();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(message);
    expect(alert).toHaveTextContent(`Your booking is still at ${oldWhen}.`);
    await waitFor(() => expect(api.calls(STAFF_SLOTS).length).toBeGreaterThan(1));
  });

  it("R4: explains CancellationWindowPassed when the window closed meanwhile", async () => {
    customerApi({
      [DETAIL]: [always(() => json(200, later))],
      [STAFF_SLOTS]: [slotsAnswer],
      [RESCHEDULE]: [apiError(422, "CancellationWindowPassed")],
    });
    renderApp("/bookings/bk1/reschedule");

    await pickAndMove();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This booking starts within 24 hours, so it can no longer be cancelled or rescheduled online.",
    );
  });

  it("R4: inside the window, shows why instead of the slots", async () => {
    customerApi({ [DETAIL]: [always(() => json(200, soon))] });
    renderApp("/bookings/bk1/reschedule");

    expect(await screen.findByText(/This booking starts within 24 hours/)).toBeInTheDocument();
    expect(screen.queryByLabelText("From")).not.toBeInTheDocument();
  });

  it("goes back to the slots with Choose another time", async () => {
    const api = customerApi({ [DETAIL]: [always(() => json(200, later))], [STAFF_SLOTS]: [slotsAnswer] });
    renderApp("/bookings/bk1/reschedule");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: /10:00-11:00 with Olive Owner/ }));
    await user.click(await screen.findByRole("button", { name: "Choose another time" }));

    expect(screen.getByRole("button", { name: /10:00-11:00 with Olive Owner/ })).toBeInTheDocument();
    expect(api.calls(RESCHEDULE)).toHaveLength(0);
  });

  it("has no accessibility violations, with the review open", async () => {
    customerApi({ [DETAIL]: [always(() => json(200, later))], [STAFF_SLOTS]: [slotsAnswer] }, "Europe/London");
    const { container } = renderApp("/bookings/bk1/reschedule");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /10:00-11:00 with Olive Owner/ }));
    await screen.findByRole("region", { name: "Move your booking?" });

    await expectNoAxeViolations(container);
  });
});

describe("home", () => {
  it("lists the businesses the customer has bookings with, by name, from every page of their bookings", async () => {
    const other = { ...business, id: "b2", name: "Afro Studio" };
    const api = customerApi({
      [KEYS.ALL_MY_BOOKINGS]: [page([later, cancelledByBusiness], "c2")],
      [`${KEYS.ALL_MY_BOOKINGS}&cursor=c2`]: [
        page([booking("bk9", "2026-10-01T15:00:00Z", "2026-10-01T16:00:00Z", { businessId: "b2" })]),
      ],
      "GET /v1/businesses/b2": [json(200, other)],
    });
    renderApp("/home");

    const section = (await screen.findByRole("heading", { level: 2, name: "Customer" })).closest("section")!;
    const links = await within(section).findAllByRole("link", { name: /Studio|Dry/ });
    expect(links.map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
      ["Afro Studio", "/b/b2"],
      ["Cut & Dry", "/b/b1"],
    ]);
    expect(within(section).getByRole("link", { name: "My bookings" })).toHaveAttribute("href", "/bookings");
    expect(api.calls("GET /v1/businesses/b1")).toHaveLength(1);
  });

  it("lists no businesses before the first booking", async () => {
    customerApi();
    renderApp("/home");

    const section = (await screen.findByRole("heading", { level: 2, name: "Customer" })).closest("section")!;
    expect(
      within(section)
        .getAllByRole("link")
        .map((l) => l.textContent),
    ).toEqual(["My bookings"]);
  });
});
