import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "../test/axe";
import { always, apiError, json } from "../test/api";
import { booking, customerApi, haircut, NOW, ownerApi, page, staffApi } from "../test/world";
import { routes } from "./routes";
import { findStatus } from "../test/status";

// T41: a booking as its staff member or the owner sees it: detail and history (getBooking, getBookingHistory: R3
// overrides, ADR 0003 moves), cancel without the customer's window (cancelBooking, R4) and reschedule (rescheduleBooking:
// R3 override, R5, R7). Screens and wording in specs/09-ui.md "Booking detail" and "Reschedule".

const GET = "GET /v1/bookings/bk2";
const HISTORY = "GET /v1/bookings/bk2/history?limit=50";
const CANCEL = "POST /v1/bookings/bk2/cancel";
const MOVE = "POST /v1/bookings/bk2/reschedule";
const SAM_SLOTS = "GET /v1/services/svc1/slots?from=2026-11-30&to=2026-12-06&staffId=s2";
const ALL_SLOTS = "GET /v1/services/svc1/slots?from=2026-11-30&to=2026-12-06";

const dan = { userId: "u8", name: "Dan Diner", email: "dan@example.test", timeZone: "Europe/London" };
const sams = booking("bk2", "2026-12-02T15:00:00Z", "2026-12-02T16:00:00Z", { staffId: "s2", customer: dan });
const SAMS_TIME = "Wednesday 2 December 2026, 10:00-11:00 America/New_York (UTC-05:00)";
const created = {
  type: "Created",
  at: "2026-11-28T15:00:00Z",
  actor: { role: "Owner", name: "Olive Owner", userId: "u1" },
  minimumNoticeOverridden: true,
  slot: { staffId: "s2", startUtc: "2026-12-01T14:00:00Z", endUtc: "2026-12-01T15:00:00Z" },
};
const moved = {
  type: "Rescheduled",
  at: "2026-11-29T16:00:00Z",
  actor: { role: "Staff", name: "Sam Staff", userId: "u2" },
  minimumNoticeOverridden: false,
  previousSlot: created.slot,
  slot: { staffId: "s2", startUtc: "2026-12-02T15:00:00Z", endUtc: "2026-12-02T16:00:00Z" },
};
const samSlot = { staffId: "s2", startUtc: "2026-12-03T19:00:00Z", endUtc: "2026-12-03T20:00:00Z" };
const SAM_SLOT_TIME = "Thursday 3 December 2026, 14:00-15:00 America/New_York (UTC-05:00)";
const oliveSlot = { staffId: "s1", startUtc: "2026-12-04T15:00:00Z", endUtc: "2026-12-04T16:00:00Z" };
const slots = (...list: object[]) => json(200, { businessTimeZone: "America/New_York", slots: list });

function renderApp(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const view = render(<RouterProvider router={router} />);
  const url = () => router.state.location.pathname + router.state.location.search;
  return { router, url, ...view };
}

/** Sam (staff s2) on their booking bk2, with its history; `over` changes the booking. */
function samApi(extra: Parameters<typeof staffApi>[0] = {}, over: Record<string, unknown> = {}) {
  return staffApi({
    [GET]: [always(() => json(200, { ...sams, ...over }))],
    [HISTORY]: [always(() => page([created, moved]))],
    ...extra,
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("booking detail", () => {
  it("shows the booking with its customer, time and duration", async () => {
    samApi();
    renderApp("/manage/bookings/bk2");

    expect(await screen.findByRole("heading", { level: 1, name: "Haircut" })).toBeInTheDocument();
    expect(screen.getByText("Haircut with Sam Staff")).toBeInTheDocument();
    expect(screen.getByText("Customer: Dan Diner (dan@example.test)")).toBeInTheDocument();
    expect(screen.getByText(`When: ${SAMS_TIME}`)).toBeInTheDocument();
    expect(
      screen.getByText("Customer's time: Wednesday 2 December 2026, 15:00-16:00 Europe/London (UTC+00:00)"),
    ).toBeInTheDocument();
    expect(screen.getByText("Duration: 1 hour")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Your bookings" })).toHaveAttribute("href", "/manage/b1/bookings");
  });

  it("R3, ADR 0003: lists the history, oldest first, with overrides", async () => {
    samApi();
    renderApp("/manage/bookings/bk2");

    const items = within(await screen.findByRole("list", { name: "History" })).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent(
      "Saturday 28 November 2026, 10:00 America/New_York (UTC-05:00): Created by Olive Owner (owner), minimum notice overridden",
    );
    expect(items[1]).toHaveTextContent(
      "Sunday 29 November 2026, 11:00 America/New_York (UTC-05:00): Moved from " +
        `Tuesday 1 December 2026, 09:00-10:00 America/New_York (UTC-05:00) to ${SAMS_TIME} by Sam Staff (staff)`,
    );
    expect(items[1]).not.toHaveTextContent("overridden");
  });

  it("shows more history on request", async () => {
    samApi({
      [HISTORY]: [always(() => page([created], "c2"))],
      "GET /v1/bookings/bk2/history?limit=50&cursor=c2": [page([moved])],
    });
    renderApp("/manage/bookings/bk2");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Show more" }));

    expect(await screen.findByText(/Moved from/)).toBeInTheDocument();
  });

  it("links the owner back to all bookings", async () => {
    ownerApi({ [GET]: [always(() => json(200, sams))], [HISTORY]: [always(() => page([created]))] });
    renderApp("/manage/bookings/bk2");

    expect(await screen.findByRole("link", { name: "All bookings" })).toHaveAttribute("href", "/manage/b1/bookings");
  });

  it("says who cancelled a cancelled booking, and offers no actions", async () => {
    samApi({}, { status: "Cancelled", cancelledAt: "2026-11-29T10:00:00Z", cancellationReason: "TimeOff" });
    renderApp("/manage/bookings/bk2");

    expect(await screen.findByText("Cancelled by Cut & Dry (time off)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Reschedule" })).not.toBeInTheDocument();
  });

  it("doesn't show the customer's time when it's the business's", async () => {
    samApi({}, { customer: { ...dan, timeZone: "America/New_York" } });
    renderApp("/manage/bookings/bk2");

    await screen.findByText(/^Customer:/);
    expect(screen.queryByText(/^Customer's time/)).not.toBeInTheDocument();
  });

  it("says a booking of a removed service can't be moved, and doesn't offer it", async () => {
    const api = samApi({
      "GET /v1/services/svc1": [always(() => json(200, { ...haircut, staff: [], removedAt: "2026-11-29T10:00:00Z" }))],
    });
    const first = renderApp("/manage/bookings/bk2");
    expect(await screen.findByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Reschedule" })).not.toBeInTheDocument();
    first.unmount();

    renderApp("/manage/bookings/bk2/reschedule");
    expect(await screen.findByText("Haircut has been removed, so this booking can't be moved.")).toBeInTheDocument();
    expect(api.calls(SAM_SLOTS)).toHaveLength(0);
  });

  it("is the not-found page for the API's 404 (a colleague's booking)", async () => {
    staffApi({ "GET /v1/bookings/bk1": [apiError(404, "NotFound")] });
    renderApp("/manage/bookings/bk1");

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't find what you were looking for.");
  });

  it("is the not-found page for the booking's own customer", async () => {
    const api = customerApi({
      "GET /v1/bookings/bk1": [always(() => json(200, booking("bk1", "2026-12-01T14:00:00Z", "2026-12-01T15:00:00Z")))],
    });
    renderApp("/manage/bookings/bk1");

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't find what you were looking for.");
    expect(api.calls("GET /v1/bookings/bk1/history?limit=50")).toHaveLength(0);
  });
});

describe("cancelling as staff or owner", () => {
  it("R4: cancels after asking, even inside the customer's window", async () => {
    const soon = { startUtc: "2026-11-30T19:00:00Z", endUtc: "2026-11-30T20:00:00Z" };
    const api = samApi({
      [GET]: [
        json(200, { ...sams, ...soon }),
        always(() =>
          json(200, {
            ...sams,
            ...soon,
            status: "Cancelled",
            cancelledAt: NOW,
            cancellationReason: "BusinessCancelled",
          }),
        ),
      ],
      [CANCEL]: [json(200, { ...sams, ...soon, status: "Cancelled" })],
    });
    renderApp("/manage/bookings/bk2");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    const ask = screen.getByRole("region", { name: "Cancel this booking?" });
    expect(ask).toHaveTextContent(
      "Haircut with Sam Staff for Dan Diner, Monday 30 November 2026, 14:00-15:00 " +
        "America/New_York (UTC-05:00). The customer will be told.",
    );
    await user.click(within(ask).getByRole("button", { name: "Cancel booking" }));

    expect(await findStatus()).toHaveTextContent("The booking has been cancelled.");
    expect(await screen.findByText("Cancelled by Cut & Dry")).toBeInTheDocument();
    expect(api.calls(CANCEL)).toHaveLength(1);
  });

  it("keeps the booking when asked to", async () => {
    const api = samApi();
    renderApp("/manage/bookings/bk2");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Keep booking" }));

    expect(screen.queryByRole("region", { name: "Cancel this booking?" })).not.toBeInTheDocument();
    expect(api.calls(CANCEL)).toHaveLength(0);
  });

  it("says a booking was already cancelled", async () => {
    samApi({ [CANCEL]: [apiError(422, "BookingCancelled")] });
    renderApp("/manage/bookings/bk2");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Cancel booking" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("This booking has already been cancelled.");
  });

  it("shows the shared error when cancelling fails", async () => {
    samApi({ [CANCEL]: [apiError(500, "InternalError")] });
    renderApp("/manage/bookings/bk2");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Cancel booking" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong on our side. Please try again.");
  });

  it("offers Cancel but not Reschedule once the booking has started, and neither once it has ended", async () => {
    const started = samApi({}, { startUtc: "2026-11-30T11:30:00Z", endUtc: "2026-11-30T12:30:00Z" });
    const first = renderApp("/manage/bookings/bk2");
    expect(await screen.findByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Reschedule" })).not.toBeInTheDocument();
    expect(started.calls(GET)).toHaveLength(1);
    first.unmount();

    samApi({}, { startUtc: "2026-11-30T10:00:00Z", endUtc: "2026-11-30T11:00:00Z" });
    renderApp("/manage/bookings/bk2");
    await screen.findByText(/^Customer:/);
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Reschedule" })).not.toBeInTheDocument();
  });
});

describe("rescheduling as staff or owner", () => {
  it("R5: moves a staff member's booking to one of their own slots", async () => {
    const api = samApi({ [SAM_SLOTS]: [always(() => slots(samSlot))], [MOVE]: [json(200, { ...sams, ...samSlot })] });
    const { url } = renderApp("/manage/bookings/bk2");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("link", { name: "Reschedule" }));
    await user.click(await screen.findByRole("button", { name: /^14:00-15:00 with Sam Staff/ }));
    const review = screen.getByRole("region", { name: "Move the booking?" });
    expect(review).toHaveTextContent(`Move the booking from ${SAMS_TIME} to ${SAM_SLOT_TIME}?`);
    expect(review).toHaveTextContent(
      "Customer's time: Thursday 3 December 2026, 19:00-20:00 Europe/London (UTC+00:00)",
    );
    expect(review).not.toHaveTextContent("inside the minimum notice");
    await user.click(within(review).getByRole("button", { name: "Move booking" }));

    expect(await findStatus()).toHaveTextContent("The booking has been moved.");
    expect(url()).toBe("/manage/bookings/bk2");
    expect(api.calls(MOVE)[0]!.body).toEqual({ startUtc: samSlot.startUtc, staffId: "s2" });
  });

  it("lets the owner move a booking to another staff member, saying so", async () => {
    const api = ownerApi({
      [GET]: [always(() => json(200, sams))],
      [HISTORY]: [always(() => page([]))],
      [ALL_SLOTS]: [always(() => slots(samSlot, oliveSlot))],
      [MOVE]: [json(200, { ...sams, ...oliveSlot })],
    });
    renderApp("/manage/bookings/bk2/reschedule");
    const user = userEvent.setup();

    expect(await screen.findByLabelText("Staff")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^10:00-11:00 with Olive Owner/ }));
    expect(screen.getByRole("region", { name: "Move the booking?" })).toHaveTextContent(
      `Move the booking from ${SAMS_TIME} to Friday 4 December 2026, 10:00-11:00 America/New_York (UTC-05:00) with Olive Owner?`,
    );
    await user.click(screen.getByRole("button", { name: "Move booking" }));

    await findStatus();
    expect(api.calls(MOVE)[0]!.body).toEqual({ startUtc: oliveSlot.startUtc, staffId: "s1" });
  });

  it("R3: includes times inside the minimum notice on request and moves with the override", async () => {
    const withNotice = `${SAM_SLOTS}&ignoreMinimumNotice=true`;
    const soon = { staffId: "s2", startUtc: "2026-11-30T13:00:00Z", endUtc: "2026-11-30T14:00:00Z" };
    const api = samApi({
      [SAM_SLOTS]: [always(() => slots(samSlot))],
      [withNotice]: [always(() => slots(soon, samSlot))],
      [MOVE]: [json(200, { ...sams, ...soon })],
    });
    const { url } = renderApp("/manage/bookings/bk2/reschedule");
    const user = userEvent.setup();

    await user.click(await screen.findByLabelText("Include times inside the minimum notice (2 hours)"));
    await user.click(screen.getByRole("button", { name: "Show times" }));
    await user.click(await screen.findByRole("button", { name: /^08:00-09:00 with Sam Staff/ }));
    expect(screen.getByRole("region", { name: "Move the booking?" })).toHaveTextContent(
      "This is inside the minimum notice (2 hours); the override will be recorded.",
    );
    await user.click(screen.getByRole("button", { name: "Move booking" }));

    await findStatus();
    expect(api.calls(MOVE)[0]!.body).toEqual({ startUtc: soon.startUtc, staffId: "s2", overrideMinimumNotice: true });
    expect(url()).toBe("/manage/bookings/bk2");
  });

  it("R5, R7: says the booking keeps its slot when the move is refused, and reloads the slots", async () => {
    const api = samApi({ [SAM_SLOTS]: [always(() => slots(samSlot))], [MOVE]: [apiError(409, "SlotConflict")] });
    renderApp("/manage/bookings/bk2/reschedule");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: /^14:00-15:00 with Sam Staff/ }));
    await user.click(screen.getByRole("button", { name: "Move booking" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Sorry, that time was just taken: 14:00-15:00 with Sam Staff on Thursday 3 December 2026.",
    );
    expect(alert).toHaveTextContent(`The booking is still at ${SAMS_TIME}.`);
    expect(api.calls(SAM_SLOTS).length).toBeGreaterThan(1);
  });

  it("says the booking was already cancelled when moving it", async () => {
    samApi({ [SAM_SLOTS]: [always(() => slots(samSlot))], [MOVE]: [apiError(422, "BookingCancelled")] });
    renderApp("/manage/bookings/bk2/reschedule");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: /^14:00-15:00 with Sam Staff/ }));
    await user.click(screen.getByRole("button", { name: "Move booking" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("This booking has already been cancelled.");
    expect(screen.queryByRole("button", { name: "Move booking" })).not.toBeInTheDocument();
  });

  it("shows the shared error in the review when moving fails", async () => {
    samApi({ [SAM_SLOTS]: [always(() => slots(samSlot))], [MOVE]: [apiError(500, "InternalError")] });
    renderApp("/manage/bookings/bk2/reschedule");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: /^14:00-15:00 with Sam Staff/ }));
    await user.click(screen.getByRole("button", { name: "Move booking" }));

    const review = screen.getByRole("region", { name: "Move the booking?" });
    expect(await within(review).findByRole("alert")).toHaveTextContent(
      "Something went wrong on our side. Please try again.",
    );
  });

  it("says a booking that has started can no longer be moved", async () => {
    const api = samApi({}, { startUtc: "2026-11-30T11:30:00Z", endUtc: "2026-11-30T12:30:00Z" });
    renderApp("/manage/bookings/bk2/reschedule");

    expect(await screen.findByText("This booking can no longer be moved.")).toBeInTheDocument();
    expect(api.calls(SAM_SLOTS)).toHaveLength(0);
  });
});

describe("booking detail accessibility", () => {
  it("has no violations, with the cancel panel and the move review open", async () => {
    samApi({ [SAM_SLOTS]: [always(() => slots(samSlot))] });
    const { container } = renderApp("/manage/bookings/bk2");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await expectNoAxeViolations(container);

    await user.click(screen.getByRole("button", { name: "Keep booking" }));
    await user.click(screen.getByRole("link", { name: "Reschedule" }));
    await user.click(await screen.findByRole("button", { name: /^14:00-15:00 with Sam Staff/ }));
    await expectNoAxeViolations(container);
  });
});
