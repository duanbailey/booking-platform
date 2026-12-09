import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "../test/axe";
import { always, apiError, json } from "../test/api";
import { NOW, ownerApi, page, staffApi } from "../test/world";
import { routes } from "./routes";
import { findStatus } from "../test/status";

// T40: story "Staff member has weekly recurring availability plus date exceptions" (R6, R8; getWeeklyAvailability,
// setWeeklyAvailability, listDateExceptions, setDateException, deleteDateException in specs/04-api.openapi.yaml).
// Staff edit their own, the owner any member's; screens and wording in specs/09-ui.md "Availability".

const WEEKLY = "GET /v1/staff/s2/weekly-availability";
const SET_WEEKLY = "PUT /v1/staff/s2/weekly-availability";
const EXCEPTIONS = "GET /v1/staff/s2/date-exceptions?from=2026-11-30&limit=50";
const XMAS = "PUT /v1/staff/s2/date-exceptions/2026-12-24";
const REMOVE_XMAS = "DELETE /v1/staff/s2/date-exceptions/2026-12-24";
const GET_SAM = "GET /v1/staff/s2";

const week = {
  blocks: [
    { dayOfWeek: "Monday", startLocal: "09:00", endLocal: "12:00" },
    { dayOfWeek: "Monday", startLocal: "13:00", endLocal: "17:00" },
    { dayOfWeek: "Wednesday", startLocal: "10:00", endLocal: "14:00" },
  ],
};
const christmasEve = { date: "2026-12-24", unavailable: true, ranges: [] };
const dec28 = {
  date: "2026-12-28",
  unavailable: false,
  ranges: [
    { startLocal: "10:00", endLocal: "14:00" },
    { startLocal: "15:00", endLocal: "17:00" },
  ],
};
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
const affected = (id: string, startUtc: string, endUtc: string) => ({ bookingId: id, staffId: "s2", startUtc, endUtc });
const tuesday9 = affected("bk1", "2026-12-01T14:00:00Z", "2026-12-01T15:00:00Z");
const TUESDAY9 = "Tuesday 1 December 2026, 09:00-10:00 America/New_York (UTC-05:00)";

function renderApp(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const view = render(<RouterProvider router={router} />);
  const url = () => router.state.location.pathname + router.state.location.search;
  return { router, url, ...view };
}

/** Sam (staff s2) on their own availability, answered every time, and `extra`. */
function samApi(extra: Parameters<typeof staffApi>[0] = {}, exceptions: unknown[] = [christmasEve, dec28]) {
  return staffApi({
    [WEEKLY]: [always(() => json(200, week))],
    [EXCEPTIONS]: [always(() => page(exceptions))],
    ...extra,
  });
}

const day = (name: string) => screen.getByRole("group", { name });
const row = (dayName: string, n: number) => within(day(dayName)).getByRole("group", { name: `${dayName}, hours ${n}` });

async function setTime(user: UserEvent, input: HTMLElement, value: string) {
  await user.clear(input);
  if (value) await user.type(input, value);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("availability page", () => {
  it("R8: shows a staff member their own weekly hours by day, Monday first, in the business's zone", async () => {
    const api = samApi();
    renderApp("/staff/s2/availability");

    expect(await screen.findByRole("heading", { level: 1, name: "Your availability" })).toBeInTheDocument();
    expect(screen.getByText("Times are in America/New_York, Cut & Dry's time zone.")).toBeInTheDocument();
    const days = within(screen.getByRole("region", { name: "Weekly hours" })).getAllByRole("group", {
      name: /^[A-Z][a-z]+day$/,
    });
    expect(days.map((d) => d.querySelector("legend")?.textContent)).toEqual([
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
      "Sunday",
    ]);
    expect(within(row("Monday", 1)).getByLabelText("From")).toHaveValue("09:00");
    expect(within(row("Monday", 1)).getByLabelText("To")).toHaveValue("12:00");
    expect(within(row("Monday", 2)).getByLabelText("From")).toHaveValue("13:00");
    expect(within(row("Wednesday", 1)).getByLabelText("To")).toHaveValue("14:00");
    expect(day("Tuesday")).toHaveTextContent("Not available");
    expect(screen.getByRole("link", { name: "Your time off" })).toHaveAttribute("href", "/staff/s2/time-off");
    expect(api.calls(GET_SAM)).toHaveLength(0);
    expect(screen.queryByRole("link", { name: /^Back to/ })).not.toBeInTheDocument();
  });

  it("R8, ADR 0011: says where hours are entered that touching hours stay separate", async () => {
    samApi();
    renderApp("/staff/s2/availability");

    const weekly = await screen.findByRole("region", { name: "Weekly hours" });
    expect(weekly).toHaveTextContent(
      "An appointment must fit inside one set of hours: 10:00-12:00 and 12:00-13:00 stay " +
        "separate. For one continuous period, enter one set of hours.",
    );
  });

  it("shows the owner a member's availability under their name, linking back to their page", async () => {
    ownerApi({
      [GET_SAM]: [always(() => json(200, sam))],
      [WEEKLY]: [always(() => json(200, week))],
      [EXCEPTIONS]: [always(() => page([]))],
    });
    renderApp("/staff/s2/availability");

    expect(await screen.findByRole("heading", { level: 1, name: "Sam Staff's availability" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Sam Staff" })).toHaveAttribute("href", "/business/staff/s2");
    expect(screen.getByRole("link", { name: "Sam Staff's time off" })).toHaveAttribute("href", "/staff/s2/time-off");
  });

  it("shows the owner their own staff row as their own", async () => {
    const api = ownerApi({
      "GET /v1/staff/s1/weekly-availability": [always(() => json(200, { blocks: [] }))],
      "GET /v1/staff/s1/date-exceptions?from=2026-11-30&limit=50": [always(() => page([]))],
    });
    renderApp("/staff/s1/availability");

    expect(await screen.findByRole("heading", { level: 1, name: "Your availability" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Olive Owner" })).toHaveAttribute("href", "/business/staff/s1");
    expect(api.calls("GET /v1/staff/s1")).toHaveLength(0);
  });

  it("is the not-found page for the owner on another business's staff member", async () => {
    const api = ownerApi({ "GET /v1/staff/s9": [apiError(403, "Forbidden")] });
    renderApp("/staff/s9/availability");

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't find what you were looking for.");
    expect(api.calls("GET /v1/staff/s9/weekly-availability")).toHaveLength(0);
  });

  it("is the not-found page for a colleague's availability", async () => {
    const api = staffApi();
    renderApp("/staff/s1/availability");

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't find what you were looking for.");
    expect(api.calls("GET /v1/staff/s1/weekly-availability")).toHaveLength(0);
  });
});

describe("weekly hours", () => {
  it("R8: saves the whole week, Monday first, after adding and changing hours", async () => {
    const api = samApi({ [SET_WEEKLY]: [json(200, week)] });
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1 });

    await user.click(within(day("Tuesday")).getByRole("button", { name: "Add hours on Tuesday" }));
    await vi.waitFor(() => expect(within(row("Tuesday", 1)).getByLabelText("From")).toHaveFocus());
    await setTime(user, within(row("Tuesday", 1)).getByLabelText("From"), "08:30");
    await setTime(user, within(row("Tuesday", 1)).getByLabelText("To"), "11:00");
    await setTime(user, within(row("Wednesday", 1)).getByLabelText("To"), "15:00");
    await user.click(screen.getByRole("button", { name: "Save weekly hours" }));

    expect(await findStatus()).toHaveTextContent("Your weekly hours have been saved.");
    expect(api.calls(SET_WEEKLY)[0]!.body).toEqual({
      blocks: [
        { dayOfWeek: "Monday", startLocal: "09:00", endLocal: "12:00" },
        { dayOfWeek: "Monday", startLocal: "13:00", endLocal: "17:00" },
        { dayOfWeek: "Tuesday", startLocal: "08:30", endLocal: "11:00" },
        { dayOfWeek: "Wednesday", startLocal: "10:00", endLocal: "15:00" },
      ],
    });
  });

  it("removes hours, moving focus to the day's Add hours, and says a day with none is not available", async () => {
    const api = samApi({ [SET_WEEKLY]: [json(200, { blocks: week.blocks.slice(0, 2) })] });
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1 });

    await user.click(within(row("Wednesday", 1)).getByRole("button", { name: "Remove Wednesday, hours 1" }));

    await vi.waitFor(() =>
      expect(within(day("Wednesday")).getByRole("button", { name: "Add hours on Wednesday" })).toHaveFocus(),
    );
    expect(day("Wednesday")).toHaveTextContent("Not available");
    await user.click(screen.getByRole("button", { name: "Save weekly hours" }));
    await findStatus();
    expect(api.calls(SET_WEEKLY)[0]!.body).toEqual({ blocks: week.blocks.slice(0, 2) });
  });

  it("saves the owner's change to a member's hours under the member's name", async () => {
    ownerApi({
      [GET_SAM]: [always(() => json(200, sam))],
      [WEEKLY]: [always(() => json(200, week))],
      [EXCEPTIONS]: [always(() => page([]))],
      [SET_WEEKLY]: [json(200, { blocks: [] })],
    });
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1 });

    await user.click(within(row("Wednesday", 1)).getByRole("button", { name: "Remove Wednesday, hours 1" }));
    await user.click(screen.getByRole("button", { name: "Save weekly hours" }));

    expect(await findStatus()).toHaveTextContent("Sam Staff's weekly hours have been saved.");
  });

  it("says there are no changes to save without calling the API", async () => {
    const api = samApi();
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1 });

    await user.click(screen.getByRole("button", { name: "Save weekly hours" }));

    expect(await findStatus()).toHaveTextContent("There are no changes to save.");
    expect(api.calls(SET_WEEKLY)).toHaveLength(0);
  });

  it("asks for a time left empty, next to it, without calling the API", async () => {
    const api = samApi();
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1 });

    await user.click(within(day("Friday")).getByRole("button", { name: "Add hours on Friday" }));
    await setTime(user, within(row("Friday", 1)).getByLabelText("From"), "09:00");
    await user.click(screen.getByRole("button", { name: "Save weekly hours" }));

    const to = within(row("Friday", 1)).getByLabelText("To");
    expect(to).toHaveAccessibleDescription("Enter a time.");
    expect(to).toHaveAttribute("aria-invalid", "true");
    await vi.waitFor(() => expect(to).toHaveFocus());
    expect(api.calls(SET_WEEKLY)).toHaveLength(0);
  });

  it("shows the API's problem with the hours above the button", async () => {
    samApi({
      [SET_WEEKLY]: [
        apiError(400, "ValidationFailed", { fields: { blocks: "Blocks on the same day must not overlap." } }),
      ],
    });
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1 });

    await setTime(user, within(row("Monday", 2)).getByLabelText("From"), "11:00");
    await user.click(screen.getByRole("button", { name: "Save weekly hours" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Blocks on the same day must not overlap.");
  });

  it("shows the shared error when saving fails", async () => {
    samApi({ [SET_WEEKLY]: [apiError(500, "InternalError")] });
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1 });

    await user.click(within(row("Wednesday", 1)).getByRole("button", { name: "Remove Wednesday, hours 1" }));
    await user.click(screen.getByRole("button", { name: "Save weekly hours" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong on our side. Please try again.");
  });

  it("R6: lists the bookings the new hours would cancel, and saves on confirmation", async () => {
    const api = samApi({
      [SET_WEEKLY]: [
        apiError(409, "ConfirmationRequired", { affectedBookings: [tuesday9] }),
        json(200, { blocks: [] }),
      ],
    });
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1 });
    await user.click(within(row("Wednesday", 1)).getByRole("button", { name: "Remove Wednesday, hours 1" }));
    await user.click(screen.getByRole("button", { name: "Save weekly hours" }));

    const confirm = await screen.findByRole("region", {
      name: "Saving these hours cancels these bookings, which would fall outside them:",
    });
    expect(within(confirm).getByRole("listitem")).toHaveTextContent(TUESDAY9);
    expect(confirm).toHaveTextContent("Their customers will be told.");
    await user.click(within(confirm).getByRole("button", { name: "Save and cancel 1 booking" }));

    expect(await findStatus()).toHaveTextContent("Your weekly hours have been saved.");
    expect(api.calls(SET_WEEKLY)[1]!.body).toEqual({
      blocks: week.blocks.slice(0, 2),
      confirm: { affectedBookingIds: ["bk1"] },
    });
  });

  it("R6: puts the saved hours back when the staff member keeps the current hours", async () => {
    const api = samApi({ [SET_WEEKLY]: [apiError(409, "ConfirmationRequired", { affectedBookings: [tuesday9] })] });
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1 });
    await user.click(within(row("Wednesday", 1)).getByRole("button", { name: "Remove Wednesday, hours 1" }));
    await user.click(screen.getByRole("button", { name: "Save weekly hours" }));

    await user.click(await screen.findByRole("button", { name: "Keep the current hours" }));

    expect(screen.queryByRole("region", { name: /cancels these bookings/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save weekly hours" })).toBeInTheDocument();
    expect(within(row("Wednesday", 1)).getByLabelText("From")).toHaveValue("10:00");
    expect(api.calls(SET_WEEKLY)).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Save weekly hours" }));
    expect(await findStatus()).toHaveTextContent("There are no changes to save.");
  });

  it("R6: shows the new list, saying it changed, when the API answers with a different one", async () => {
    const other = affected("bk2", "2026-12-02T15:00:00Z", "2026-12-02T16:00:00Z");
    samApi({
      [SET_WEEKLY]: [
        apiError(409, "ConfirmationRequired", { affectedBookings: [tuesday9] }),
        apiError(409, "ConfirmationRequired", { affectedBookings: [tuesday9, other] }),
      ],
    });
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1 });
    await user.click(within(row("Wednesday", 1)).getByRole("button", { name: "Remove Wednesday, hours 1" }));
    await user.click(screen.getByRole("button", { name: "Save weekly hours" }));
    await user.click(await screen.findByRole("button", { name: "Save and cancel 1 booking" }));

    expect(await screen.findByText("The list has changed since you last looked.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save and cancel 2 bookings" })).toBeInTheDocument();
  });
});

describe("date exceptions", () => {
  it("R8: lists the exceptions from today, with their hours", async () => {
    samApi();
    renderApp("/staff/s2/availability");

    const list = await screen.findByRole("list", { name: "Date exceptions" });
    const items = within(list).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("Thursday 24 December 2026: Not available");
    expect(items[1]).toHaveTextContent("Monday 28 December 2026: 10:00-14:00, 15:00-17:00");
    expect(within(items[0]!).getByRole("button", { name: "Edit Thursday 24 December 2026" })).toBeInTheDocument();
    expect(within(items[0]!).getByRole("button", { name: "Remove Thursday 24 December 2026" })).toBeInTheDocument();
  });

  it("says when there are none", async () => {
    samApi({}, []);
    renderApp("/staff/s2/availability");

    expect(await screen.findByText("No upcoming date exceptions.")).toBeInTheDocument();
  });

  it("shows more exceptions on request", async () => {
    const api = samApi({
      [EXCEPTIONS]: [always(() => page([christmasEve], "c2"))],
      "GET /v1/staff/s2/date-exceptions?from=2026-11-30&limit=50&cursor=c2": [page([dec28])],
    });
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Show more" }));

    expect(await screen.findByText(/^Monday 28 December 2026/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
    expect(api.calls("GET /v1/staff/s2/date-exceptions?from=2026-11-30&limit=50&cursor=c2")).toHaveLength(1);
  });

  it("R8: marks a date as not available", async () => {
    const api = samApi({ [XMAS]: [json(200, christmasEve)] }, []);
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Add a date exception" }));
    const form = screen.getByRole("form", { name: "Add a date exception" });
    await user.type(within(form).getByLabelText("Date"), "2026-12-24");
    expect(within(form).getByRole("radio", { name: "Not available all day" })).toBeChecked();
    await user.click(within(form).getByRole("button", { name: "Save exception" }));

    expect(await findStatus()).toHaveTextContent("The exception for Thursday 24 December 2026 has been saved.");
    expect(api.calls(XMAS)[0]!.body).toEqual({ unavailable: true });
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
  });

  it("R8: sets different hours for a date, with the touching-hours note", async () => {
    const api = samApi(
      {
        [XMAS]: [
          json(200, { date: "2026-12-24", unavailable: false, ranges: [{ startLocal: "10:00", endLocal: "13:00" }] }),
        ],
      },
      [],
    );
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Add a date exception" }));
    const form = screen.getByRole("form", { name: "Add a date exception" });
    await user.type(within(form).getByLabelText("Date"), "2026-12-24");
    await user.click(within(form).getByRole("radio", { name: "Different hours" }));
    expect(form).toHaveTextContent("An appointment must fit inside one set of hours");
    const hours = within(form).getByRole("group", { name: "Hours 1" });
    await vi.waitFor(() => expect(within(hours).getByLabelText("From")).toHaveFocus());
    await setTime(user, within(hours).getByLabelText("From"), "10:00");
    await setTime(user, within(hours).getByLabelText("To"), "13:00");
    await user.click(within(form).getByRole("button", { name: "Save exception" }));

    await findStatus();
    expect(api.calls(XMAS)[0]!.body).toEqual({ ranges: [{ startLocal: "10:00", endLocal: "13:00" }] });
  });

  it("says a past date's exception was saved but isn't listed", async () => {
    const pastDay = "PUT /v1/staff/s2/date-exceptions/2026-11-20";
    samApi({ [pastDay]: [json(200, { ...christmasEve, date: "2026-11-20" })] }, []);
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Add a date exception" }));
    await user.type(screen.getByLabelText("Date"), "2026-11-20");
    await user.click(screen.getByRole("button", { name: "Save exception" }));

    expect(await findStatus()).toHaveTextContent(
      "The exception for Friday 20 November 2026 has been saved. Past dates aren't listed.",
    );
  });

  it("warns that a date which already has an exception will be replaced", async () => {
    samApi();
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Add a date exception" }));
    const date = screen.getByLabelText("Date");
    expect(date).not.toHaveAccessibleDescription();
    await user.type(date, "2026-12-24");

    expect(date).toHaveAccessibleDescription("Thursday 24 December 2026 already has an exception; saving replaces it.");
  });

  it("starts the list afresh after a change, and shows an error when more can't be loaded", async () => {
    const next = "GET /v1/staff/s2/date-exceptions?from=2026-11-30&limit=50&cursor=c2";
    samApi({
      [EXCEPTIONS]: [always(() => page([christmasEve], "c2"))],
      [next]: [page([dec28]), apiError(500, "InternalError")],
      [REMOVE_XMAS]: [new Response(null, { status: 204 })],
    });
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByText(/^Monday 28 December 2026/);

    await user.click(screen.getByRole("button", { name: "Remove Thursday 24 December 2026" }));
    await findStatus();

    await waitFor(() => expect(screen.queryByText(/^Monday 28 December 2026/)).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong on our side. Please try again.");
  });

  it("edits an exception in the same form, prefilled, with the date fixed", async () => {
    const api = samApi({ "PUT /v1/staff/s2/date-exceptions/2026-12-28": [json(200, dec28)] });
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Edit Monday 28 December 2026" }));
    const form = screen.getByRole("form", { name: "Edit Monday 28 December 2026" });
    expect(within(form).queryByLabelText("Date")).not.toBeInTheDocument();
    expect(within(form).getByRole("radio", { name: "Different hours" })).toBeChecked();
    expect(within(within(form).getByRole("group", { name: "Hours 2" })).getByLabelText("From")).toHaveValue("15:00");
    await user.click(
      within(within(form).getByRole("group", { name: "Hours 2" })).getByRole("button", { name: "Remove hours 2" }),
    );
    await user.click(within(form).getByRole("button", { name: "Save exception" }));

    expect(await findStatus()).toHaveTextContent("The exception for Monday 28 December 2026 has been saved.");
    expect(api.calls("PUT /v1/staff/s2/date-exceptions/2026-12-28")[0]!.body).toEqual({
      ranges: [{ startLocal: "10:00", endLocal: "14:00" }],
    });
  });

  it("closes the form on Cancel without calling the API", async () => {
    const api = samApi();
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Add a date exception" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Add a date exception" })).toHaveFocus());
    expect(api.calls(XMAS)).toHaveLength(0);
  });

  it("asks for an empty date or time, without calling the API", async () => {
    const api = samApi();
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Add a date exception" }));
    const form = screen.getByRole("form", { name: "Add a date exception" });
    await user.click(within(form).getByRole("radio", { name: "Different hours" }));
    await user.click(within(form).getByRole("button", { name: "Save exception" }));

    expect(within(form).getByLabelText("Date")).toHaveAccessibleDescription("Enter a date.");
    await vi.waitFor(() => expect(within(form).getByLabelText("Date")).toHaveFocus());
    expect(
      within(within(form).getByRole("group", { name: "Hours 1" })).getByLabelText("From"),
    ).toHaveAccessibleDescription("Enter a time.");
    expect(api.calls(XMAS)).toHaveLength(0);
  });

  it("shows the API's problem with the date next to it", async () => {
    samApi({ [XMAS]: [apiError(400, "ValidationFailed", { fields: { date: "Must not be in the past." } })] }, []);
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Add a date exception" }));
    await user.type(screen.getByLabelText("Date"), "2026-12-24");
    await user.click(screen.getByRole("button", { name: "Save exception" }));

    await waitFor(() => expect(screen.getByLabelText("Date")).toHaveAccessibleDescription("Must not be in the past."));
  });

  it("R6: lists the bookings the exception would cancel, and saves on confirmation", async () => {
    const api = samApi(
      {
        [XMAS]: [apiError(409, "ConfirmationRequired", { affectedBookings: [tuesday9] }), json(200, christmasEve)],
      },
      [],
    );
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Add a date exception" }));
    await user.type(screen.getByLabelText("Date"), "2026-12-24");
    await user.click(screen.getByRole("button", { name: "Save exception" }));

    const confirm = await screen.findByRole("region", {
      name: "Saving this exception cancels these bookings, which would fall outside it:",
    });
    expect(within(confirm).getByRole("listitem")).toHaveTextContent(TUESDAY9);
    expect(confirm).toHaveTextContent("Their customers will be told.");
    await user.click(within(confirm).getByRole("button", { name: "Save and cancel 1 booking" }));

    expect(await findStatus()).toHaveTextContent("The exception for Thursday 24 December 2026 has been saved.");
    expect(api.calls(XMAS)[1]!.body).toEqual({ unavailable: true, confirm: { affectedBookingIds: ["bk1"] } });
  });

  it("R6: closes the form and changes nothing when the staff member keeps the current hours", async () => {
    const api = samApi({ [XMAS]: [apiError(409, "ConfirmationRequired", { affectedBookings: [tuesday9] })] }, []);
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Add a date exception" }));
    await user.type(screen.getByLabelText("Date"), "2026-12-24");
    await user.click(screen.getByRole("button", { name: "Save exception" }));

    await user.click(await screen.findByRole("button", { name: "Keep the current hours" }));

    expect(screen.queryByRole("region", { name: /cancels these bookings/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Add a date exception" })).toHaveFocus());
    expect(api.calls(XMAS)).toHaveLength(1);
  });

  it("removes an exception without asking first", async () => {
    const api = samApi({ [REMOVE_XMAS]: [new Response(null, { status: 204 })] });
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Remove Thursday 24 December 2026" }));

    expect(await findStatus()).toHaveTextContent("The exception for Thursday 24 December 2026 has been removed.");
    expect(api.calls(REMOVE_XMAS)).toHaveLength(1);
  });

  it("R6: lists the bookings removing an exception would cancel, and confirms in the query", async () => {
    const other = affected("bk2", "2026-12-24T16:00:00Z", "2026-12-24T17:00:00Z");
    const api = samApi({
      [REMOVE_XMAS]: [apiError(409, "ConfirmationRequired", { affectedBookings: [tuesday9, other] })],
      [`${REMOVE_XMAS}?confirmAffectedBookingIds=bk1%2Cbk2`]: [new Response(null, { status: 204 })],
    });
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Remove Thursday 24 December 2026" }));

    const confirm = await screen.findByRole("region", {
      name: "Removing this exception cancels these bookings, which would fall outside the weekly hours:",
    });
    expect(within(confirm).getAllByRole("listitem")[0]).toHaveTextContent(TUESDAY9);
    await user.click(within(confirm).getByRole("button", { name: "Remove and cancel 2 bookings" }));

    expect(await findStatus()).toHaveTextContent("The exception for Thursday 24 December 2026 has been removed.");
    expect(api.calls(`${REMOVE_XMAS}?confirmAffectedBookingIds=bk1%2Cbk2`)).toHaveLength(1);
  });

  it("R6: keeps the exception when asked to", async () => {
    const api = samApi({ [REMOVE_XMAS]: [apiError(409, "ConfirmationRequired", { affectedBookings: [tuesday9] })] });
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Remove Thursday 24 December 2026" }));

    await user.click(await screen.findByRole("button", { name: "Keep the exception" }));

    expect(screen.queryByRole("region", { name: /cancels these bookings/ })).not.toBeInTheDocument();
    expect(api.calls(REMOVE_XMAS)).toHaveLength(1);
  });

  it("shows the shared error when removing fails", async () => {
    samApi({ [REMOVE_XMAS]: [apiError(500, "InternalError")] });
    renderApp("/staff/s2/availability");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Remove Thursday 24 December 2026" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong on our side. Please try again.");
  });
});

describe("links to availability and time off", () => {
  it("links a staff member to their own pages from home", async () => {
    staffApi();
    renderApp("/home");

    const section = await screen.findByRole("region", { name: "Staff" });
    expect(within(section).getByRole("link", { name: "Your availability" })).toHaveAttribute(
      "href",
      "/staff/s2/availability",
    );
    expect(within(section).getByRole("link", { name: "Your time off" })).toHaveAttribute("href", "/staff/s2/time-off");
  });

  it("names the business when the staff member works at several", async () => {
    staffApi(
      {
        "GET /v1/businesses/b2": [
          always(() => json(200, { id: "b2", name: "Fade Street", timeZone: "Europe/London" })),
        ],
      },
      [{ staffId: "s7", businessId: "b2" }],
    );
    renderApp("/home");

    const section = await screen.findByRole("region", { name: "Staff" });
    expect(within(section).getByRole("link", { name: "Your availability at Cut & Dry" })).toHaveAttribute(
      "href",
      "/staff/s2/availability",
    );
    expect(within(section).getByRole("link", { name: "Your time off at Cut & Dry" })).toHaveAttribute(
      "href",
      "/staff/s2/time-off",
    );
    expect(within(section).getByRole("link", { name: "Your availability at Fade Street" })).toHaveAttribute(
      "href",
      "/staff/s7/availability",
    );
    expect(within(section).getByRole("link", { name: "Your time off at Fade Street" })).toHaveAttribute(
      "href",
      "/staff/s7/time-off",
    );
  });

  it("links the owner to a member's pages from the member's page, but not a removed member's", async () => {
    const services = "GET /v1/businesses/b1/services?limit=200";
    ownerApi({ [GET_SAM]: [always(() => json(200, sam))], [services]: [always(() => page([]))] });
    const first = renderApp("/business/staff/s2");

    expect(await screen.findByRole("link", { name: "Availability" })).toHaveAttribute("href", "/staff/s2/availability");
    expect(screen.getByRole("link", { name: "Time off" })).toHaveAttribute("href", "/staff/s2/time-off");
    first.unmount();

    ownerApi({
      [GET_SAM]: [always(() => json(200, { ...sam, removedAt: "2026-11-20T15:00:00Z" }))],
      [services]: [always(() => page([]))],
    });
    renderApp("/business/staff/s2");
    await screen.findByText(/was removed from Cut & Dry/);
    expect(screen.queryByRole("link", { name: "Availability" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Time off" })).not.toBeInTheDocument();
  });
});

describe("availability accessibility", () => {
  it("has no violations, with the exception form and a confirm step open", async () => {
    samApi({ [SET_WEEKLY]: [apiError(409, "ConfirmationRequired", { affectedBookings: [tuesday9] })] });
    const { container } = renderApp("/staff/s2/availability");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1 });
    await expectNoAxeViolations(container);

    await user.click(screen.getByRole("button", { name: "Add a date exception" }));
    await user.click(screen.getByRole("radio", { name: "Different hours" }));
    await user.click(within(row("Wednesday", 1)).getByRole("button", { name: "Remove Wednesday, hours 1" }));
    await user.click(screen.getByRole("button", { name: "Save weekly hours" }));
    await screen.findByRole("button", { name: "Save and cancel 1 booking" });

    await expectNoAxeViolations(container);
  });
});
