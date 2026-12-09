import { render, screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "../test/axe";
import { always, apiError, json } from "../test/api";
import { NOW, ownerApi, page, staffApi } from "../test/world";
import { routes } from "./routes";
import { findStatus } from "../test/status";

// T40: story "Staff or owner blocks time off, which handles existing bookings" (R6; listTimeOff, createTimeOff,
// deleteTimeOff in specs/04-api.openapi.yaml). Times are entered in the business's zone (R2). Screens and wording in
// specs/09-ui.md "Time off".

const LIST = "GET /v1/staff/s2/time-off?from=2026-11-30T12%3A00%3A00.000Z&limit=50";
const BLOCK = "POST /v1/staff/s2/time-off";
const REMOVE = "DELETE /v1/time-off/to1";

const holiday = { id: "to1", staffId: "s2", startUtc: "2027-01-04T14:00:00Z", endUtc: "2027-01-08T22:00:00Z" };
const HOLIDAY = "Monday 4 January 2027, 09:00 - Friday 8 January 2027, 17:00 America/New_York (UTC-05:00)";
const dentist = { id: "to2", staffId: "s2", startUtc: "2026-12-02T15:00:00Z", endUtc: "2026-12-02T17:00:00Z" };
const sam = {
  staffId: "s2",
  businessId: "b1",
  userId: "u2",
  name: "Sam Staff",
  removedAt: null,
  email: "sam@example.test",
  invitePending: false,
  serviceIds: [],
};
const tuesday9 = { bookingId: "bk1", staffId: "s2", startUtc: "2026-12-01T14:00:00Z", endUtc: "2026-12-01T15:00:00Z" };

function renderApp(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const view = render(<RouterProvider router={router} />);
  return { router, ...view };
}

/** Sam (staff s2) on their own time off, answered every time, and `extra`. */
function samApi(extra: Parameters<typeof staffApi>[0] = {}, items: unknown[] = [holiday]) {
  return staffApi({ [LIST]: [always(() => page(items))], ...extra });
}

async function fill(
  user: UserEvent,
  values: { fromDate?: string; fromTime?: string; toDate?: string; toTime?: string },
) {
  const form = screen.getByRole("form", { name: "Block time off" });
  const fields: [string, string | undefined][] = [
    ["From date", values.fromDate],
    ["From time", values.fromTime],
    ["To date", values.toDate],
    ["To time", values.toTime],
  ];
  for (const [label, value] of fields) {
    if (value) await user.type(within(form).getByLabelText(label), value);
  }
  return form;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("time off page", () => {
  it("lists a staff member's own time off that hasn't ended, in the business's zone", async () => {
    samApi();
    renderApp("/staff/s2/time-off");

    expect(await screen.findByRole("heading", { level: 1, name: "Your time off" })).toBeInTheDocument();
    expect(screen.getByText("Times are in America/New_York, Cut & Dry's time zone.")).toBeInTheDocument();
    const item = within(screen.getByRole("list", { name: "Upcoming time off" })).getByRole("listitem");
    expect(item).toHaveTextContent(HOLIDAY);
    expect(within(item).getByRole("button", { name: `Remove time off ${HOLIDAY}` })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Your availability" })).toHaveAttribute("href", "/staff/s2/availability");
  });

  it("says when there is none", async () => {
    samApi({}, []);
    renderApp("/staff/s2/time-off");

    expect(await screen.findByText("No upcoming time off.")).toBeInTheDocument();
  });

  it("shows more on request", async () => {
    const more = "GET /v1/staff/s2/time-off?from=2026-11-30T12%3A00%3A00.000Z&limit=50&cursor=c2";
    samApi({ [LIST]: [always(() => page([dentist], "c2"))], [more]: [page([holiday])] });
    renderApp("/staff/s2/time-off");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Show more" }));

    expect(await screen.findByText(HOLIDAY)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
  });

  it("shows an error when more can't be loaded", async () => {
    const more = "GET /v1/staff/s2/time-off?from=2026-11-30T12%3A00%3A00.000Z&limit=50&cursor=c2";
    samApi({ [LIST]: [always(() => page([dentist], "c2"))], [more]: [apiError(500, "InternalError")] });
    renderApp("/staff/s2/time-off");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Show more" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong on our side. Please try again.");
  });

  it("shows the owner a member's time off under their name", async () => {
    ownerApi({ "GET /v1/staff/s2": [always(() => json(200, sam))], [LIST]: [always(() => page([]))] });
    renderApp("/staff/s2/time-off");

    expect(await screen.findByRole("heading", { level: 1, name: "Sam Staff's time off" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Sam Staff" })).toHaveAttribute("href", "/business/staff/s2");
    expect(screen.getByRole("link", { name: "Sam Staff's availability" })).toHaveAttribute(
      "href",
      "/staff/s2/availability",
    );
  });

  it("is the not-found page for a colleague's time off", async () => {
    staffApi();
    renderApp("/staff/s1/time-off");

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't find what you were looking for.");
  });
});

describe("blocking time off", () => {
  it("R6: blocks time off entered in the business's zone", async () => {
    const api = samApi({ [BLOCK]: [json(201, dentist)] });
    renderApp("/staff/s2/time-off");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1 });

    const form = await fill(user, { fromDate: "2026-12-02", fromTime: "10:00", toDate: "2026-12-02", toTime: "12:00" });
    await user.click(within(form).getByRole("button", { name: "Block time off" }));

    expect(await findStatus()).toHaveTextContent("Time off has been blocked.");
    expect(api.calls(BLOCK)[0]!.body).toEqual({
      startUtc: "2026-12-02T15:00:00.000Z",
      endUtc: "2026-12-02T17:00:00.000Z",
    });
    expect(api.calls(LIST).length).toBeGreaterThan(1);
  });

  it("asks for empty fields next to them, without calling the API", async () => {
    const api = samApi();
    renderApp("/staff/s2/time-off");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1 });

    const form = await fill(user, { fromDate: "2026-12-02", toTime: "12:00" });
    await user.click(within(form).getByRole("button", { name: "Block time off" }));

    expect(within(form).getByLabelText("From time")).toHaveAccessibleDescription("Enter a time.");
    await vi.waitFor(() => expect(within(form).getByLabelText("From time")).toHaveFocus());
    expect(within(form).getByLabelText("To date")).toHaveAccessibleDescription("Enter a date.");
    expect(within(form).getByLabelText("From date")).not.toHaveAttribute("aria-invalid");
    expect(api.calls(BLOCK)).toHaveLength(0);
  });

  it("R2: says a time skipped by spring-forward doesn't exist", async () => {
    const api = samApi();
    renderApp("/staff/s2/time-off");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1 });

    const form = await fill(user, { fromDate: "2027-03-14", fromTime: "02:30", toDate: "2027-03-14", toTime: "05:00" });
    await user.click(within(form).getByRole("button", { name: "Block time off" }));

    expect(within(form).getByLabelText("From time")).toHaveAccessibleDescription(
      "That time doesn't exist on Sunday 14 March 2027 because the clocks go forward.",
    );
    expect(api.calls(BLOCK)).toHaveLength(0);
  });

  it("R2: takes the first occurrence of a time repeated by fall-back", async () => {
    const api = samApi({ [BLOCK]: [json(201, dentist)] });
    renderApp("/staff/s2/time-off");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1 });

    const form = await fill(user, { fromDate: "2027-11-07", fromTime: "01:30", toDate: "2027-11-07", toTime: "03:00" });
    await user.click(within(form).getByRole("button", { name: "Block time off" }));

    await findStatus();
    expect(api.calls(BLOCK)[0]!.body).toEqual({
      startUtc: "2027-11-07T05:30:00.000Z",
      endUtc: "2027-11-07T08:00:00.000Z",
    });
  });

  it("says the end must be after the start, next to To time", async () => {
    samApi({ [BLOCK]: [apiError(400, "ValidationFailed", { fields: { endUtc: "Must be after startUtc." } })] });
    renderApp("/staff/s2/time-off");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1 });

    const form = await fill(user, { fromDate: "2026-12-02", fromTime: "12:00", toDate: "2026-12-02", toTime: "10:00" });
    await user.click(within(form).getByRole("button", { name: "Block time off" }));

    expect(await within(form).findByText("The end must be after the start.")).toBeInTheDocument();
    expect(within(form).getByLabelText("To time")).toHaveAccessibleDescription("The end must be after the start.");
    expect(form).not.toHaveTextContent("startUtc");
  });

  it("R6: lists the bookings the time off would cancel, and blocks it on confirmation", async () => {
    const api = samApi({
      [BLOCK]: [apiError(409, "ConfirmationRequired", { affectedBookings: [tuesday9] }), json(201, dentist)],
    });
    renderApp("/staff/s2/time-off");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1 });
    const form = await fill(user, { fromDate: "2026-12-01", fromTime: "08:00", toDate: "2026-12-01", toTime: "12:00" });
    await user.click(within(form).getByRole("button", { name: "Block time off" }));

    const confirm = await screen.findByRole("region", { name: "Blocking this time off cancels these bookings:" });
    expect(within(confirm).getByRole("listitem")).toHaveTextContent(
      "Tuesday 1 December 2026, 09:00-10:00 America/New_York (UTC-05:00)",
    );
    expect(confirm).toHaveTextContent("Their customers will be told.");
    await user.click(within(confirm).getByRole("button", { name: "Block time off and cancel 1 booking" }));

    expect(await findStatus()).toHaveTextContent("Time off has been blocked.");
    expect(api.calls(BLOCK)[1]!.body).toEqual({
      startUtc: "2026-12-01T13:00:00.000Z",
      endUtc: "2026-12-01T17:00:00.000Z",
      confirm: { affectedBookingIds: ["bk1"] },
    });
  });

  it("R6: changes nothing when the staff member doesn't block it", async () => {
    const api = samApi({ [BLOCK]: [apiError(409, "ConfirmationRequired", { affectedBookings: [tuesday9] })] });
    renderApp("/staff/s2/time-off");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1 });
    const form = await fill(user, { fromDate: "2026-12-01", fromTime: "08:00", toDate: "2026-12-01", toTime: "12:00" });
    await user.click(within(form).getByRole("button", { name: "Block time off" }));

    await user.click(await screen.findByRole("button", { name: "Don't block this time" }));

    expect(screen.queryByRole("region", { name: /cancels these bookings/ })).not.toBeInTheDocument();
    expect(within(form).getByRole("button", { name: "Block time off" })).toBeInTheDocument();
    expect(api.calls(BLOCK)).toHaveLength(1);
  });

  it("R6: shows the new list, saying it changed, when the API answers with a different one", async () => {
    const other = { ...tuesday9, bookingId: "bk2", startUtc: "2026-12-01T15:00:00Z", endUtc: "2026-12-01T16:00:00Z" };
    samApi({
      [BLOCK]: [
        apiError(409, "ConfirmationRequired", { affectedBookings: [tuesday9] }),
        apiError(409, "ConfirmationRequired", { affectedBookings: [tuesday9, other] }),
      ],
    });
    renderApp("/staff/s2/time-off");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1 });
    const form = await fill(user, { fromDate: "2026-12-01", fromTime: "08:00", toDate: "2026-12-01", toTime: "12:00" });
    await user.click(within(form).getByRole("button", { name: "Block time off" }));
    await user.click(await screen.findByRole("button", { name: "Block time off and cancel 1 booking" }));

    expect(await screen.findByText("The list has changed since you last looked.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Block time off and cancel 2 bookings" })).toBeInTheDocument();
  });
});

describe("removing time off", () => {
  it("removes time off without asking first", async () => {
    const api = samApi({ [REMOVE]: [new Response(null, { status: 204 })] });
    renderApp("/staff/s2/time-off");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: `Remove time off ${HOLIDAY}` }));

    expect(await findStatus()).toHaveTextContent("Time off has been removed.");
    expect(api.calls(REMOVE)).toHaveLength(1);
  });

  it("shows the shared error when removing fails", async () => {
    samApi({ [REMOVE]: [apiError(500, "InternalError")] });
    renderApp("/staff/s2/time-off");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: `Remove time off ${HOLIDAY}` }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong on our side. Please try again.");
  });
});

describe("time off accessibility", () => {
  it("has no violations, with errors and the confirm step shown", async () => {
    samApi({ [BLOCK]: [apiError(409, "ConfirmationRequired", { affectedBookings: [tuesday9] })] });
    const { container } = renderApp("/staff/s2/time-off");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1 });
    const form = screen.getByRole("form", { name: "Block time off" });
    await user.click(within(form).getByRole("button", { name: "Block time off" }));
    await expectNoAxeViolations(container);

    await fill(user, { fromDate: "2026-12-01", fromTime: "08:00", toDate: "2026-12-01", toTime: "12:00" });
    await user.click(within(form).getByRole("button", { name: "Block time off" }));
    await screen.findByRole("button", { name: "Block time off and cancel 1 booking" });

    await expectNoAxeViolations(container);
  });
});
