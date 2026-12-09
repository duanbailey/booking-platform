import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "../test/axe";
import { always, apiError, json } from "../test/api";
import { business, customerApi, haircut, NOW, ownerApi, page } from "../test/world";
import { routes } from "./routes";
import { findStatus } from "../test/status";

// T38: the owner's business setup. Stories "Owner sets up their business", "Owner defines services", "Owner changes
// the business's time zone" (specs/02-requirements.md); the R2, R3, R4, R6 and R8 settings; the confirm pattern
// (specs/04-api.openapi.yaml); screens and wording in specs/09-ui.md.

const SETTINGS = "PATCH /v1/businesses/b1/settings";
const TZ_CHANGE = "POST /v1/businesses/b1/time-zone-change";
const TZ_HISTORY = "GET /v1/businesses/b1/time-zone-changes?limit=50";
const SERVICES = "GET /v1/businesses/b1/services?limit=200";
const CREATE_SERVICE = "POST /v1/businesses/b1/services";
const UPDATE_SERVICE = "PATCH /v1/services/svc1";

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
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("home", () => {
  it("links the owner to their business page, settings, time zone, services, staff and bookings", async () => {
    ownerApi();
    renderApp("/home");

    const section = (await screen.findByRole("heading", { level: 2, name: "Owner" })).closest("section")!;
    const links = within(section)
      .getAllByRole("link")
      .map((l) => [l.textContent, l.getAttribute("href")]);
    expect(links).toEqual([
      ["Your business page", "/b/b1"],
      ["Business settings", "/business"],
      ["Time zone", "/business/time-zone"],
      ["Services", "/business/services"],
      ["Staff", "/business/staff"],
      ["All bookings", "/manage/b1/bookings"],
      ["Book for a customer", "/manage/b1/book"],
    ]);
  });
});

describe("business settings", () => {
  it("shows the settings and saves only the changed ones", async () => {
    const api = ownerApi({ [SETTINGS]: [json(200, { ...business, name: "Cut & Colour", minNoticeMinutes: 60 })] });
    renderApp("/business");
    const user = userEvent.setup();

    expect(await screen.findByRole("heading", { level: 1, name: "Business settings" })).toBeInTheDocument();
    const name = screen.getByLabelText("Name");
    expect(name).toHaveValue("Cut & Dry");
    expect(screen.getByLabelText("Minimum notice (minutes)")).toHaveValue(120);
    expect(screen.getByLabelText("Cancellation window (hours)")).toHaveValue(24);
    expect(screen.getByLabelText("Advance booking window (days)")).toHaveValue(21);
    expect(screen.getByLabelText("Slot step (minutes)")).toHaveValue(30);
    expect(screen.getByLabelText("Minimum notice (minutes)")).toHaveAccessibleDescription("Default: 120");
    await user.clear(name);
    await user.type(name, "Cut & Colour");
    await user.clear(screen.getByLabelText("Minimum notice (minutes)"));
    await user.type(screen.getByLabelText("Minimum notice (minutes)"), "60");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await findStatus()).toHaveTextContent("Your settings have been saved.");
    expect(api.calls(SETTINGS)[0]!.body).toEqual({ name: "Cut & Colour", minNoticeMinutes: 60 });
  });

  it("says there is nothing to save when nothing changed", async () => {
    const api = ownerApi();
    renderApp("/business");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Save" }));

    expect(await findStatus()).toHaveTextContent("There are no changes to save.");
    expect(api.calls(SETTINGS)).toHaveLength(0);
  });

  it("shows the API's field errors next to the fields", async () => {
    ownerApi({
      [SETTINGS]: [apiError(400, "ValidationFailed", { fields: { slotStepMinutes: "Must be between 1 and 1440." } })],
    });
    renderApp("/business");
    const user = userEvent.setup();
    const step = await screen.findByLabelText("Slot step (minutes)");
    await user.clear(step);
    await user.type(step, "0");

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(step).toHaveAccessibleDescription(/Must be between 1 and 1440\./));
    await vi.waitFor(() => expect(step).toHaveFocus());
  });

  it("copies the shareable link", async () => {
    const user = userEvent.setup(); // before the stub: user-event installs a clipboard of its own
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    ownerApi();
    renderApp("/business");
    const address = `${window.location.origin}/b/b1`;

    expect(await screen.findByLabelText("Your business link")).toHaveValue(address);
    expect(screen.getByRole("link", { name: "Open your business page" })).toHaveAttribute("href", "/b/b1");
    await user.click(screen.getByRole("button", { name: "Copy link" }));

    expect(writeText).toHaveBeenCalledWith(address);
    expect(await screen.findByText("Link copied.")).toBeInTheDocument();
  });

  it("says so when the browser refuses to copy", async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: vi.fn(async () => {
          throw new Error("denied");
        }),
      },
    });
    ownerApi();
    renderApp("/business");

    await user.click(await screen.findByRole("button", { name: "Copy link" }));

    expect(await screen.findByText("Couldn't copy the link. Select it and copy it yourself.")).toBeInTheDocument();
  });

  it("isn't there for a user who doesn't own a business", async () => {
    customerApi();
    renderApp("/business");

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't find what you were looking for.");
  });

  it("has no accessibility violations", async () => {
    ownerApi();
    const { container } = renderApp("/business");
    await screen.findByLabelText("Name");

    await expectNoAxeViolations(container);
  });
});

describe("time zone", () => {
  const london = { ...business, timeZone: "Europe/London" };
  const change = (id: string, from: string, to: string, changedAt: string, changedBy = "u1") => ({
    id,
    businessId: "b1",
    oldTimeZone: from,
    newTimeZone: to,
    changedBy,
    changedAt,
  });
  const affected = (id: string, startUtc: string, endUtc: string, staffId = "s2") => ({
    bookingId: id,
    staffId,
    startUtc,
    endUtc,
  });

  async function chooseLondon() {
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText("New time zone"), "Europe/London");
    await user.click(screen.getByRole("button", { name: "Change time zone" }));
    return user;
  }

  it("changes the time zone and shows the change in the history", async () => {
    const api = ownerApi({
      "GET /v1/businesses/b1": [json(200, business), always(() => json(200, london))],
      [TZ_HISTORY]: [page([]), always(() => page([change("c1", "America/New_York", "Europe/London", NOW)]))],
      [TZ_CHANGE]: [json(200, london)],
    });
    renderApp("/business/time-zone");

    expect(await screen.findByText("Current time zone: America/New_York")).toBeInTheDocument();
    expect(screen.getByText("No changes yet.")).toBeInTheDocument();
    await chooseLondon();

    expect(await findStatus()).toHaveTextContent(
      "The time zone is now Europe/London. Customers whose bookings now fall at a different local time have been told.",
    );
    expect(api.calls(TZ_CHANGE)[0]!.body).toEqual({ timeZone: "Europe/London" });
    expect(await screen.findByText("Current time zone: Europe/London")).toBeInTheDocument();
    expect(screen.getByRole("listitem")).toHaveTextContent(
      "Monday 30 November 2026, 12:00 Europe/London (UTC+00:00): America/New_York to Europe/London, by you",
    );
  });

  it("says the zone is already set without calling the API", async () => {
    const api = ownerApi({ [TZ_HISTORY]: [always(() => page([]))] });
    renderApp("/business/time-zone");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Change time zone" }));

    expect(await findStatus()).toHaveTextContent("That is already the business's time zone.");
    expect(api.calls(TZ_CHANGE)).toHaveLength(0);
  });

  it("R6: lists the bookings that would be cancelled, and changes on confirmation", async () => {
    const one = affected("bk1", "2026-12-01T14:00:00Z", "2026-12-01T15:00:00Z");
    const api = ownerApi({
      // The page reloads after the 409 too, while the zone is still New York.
      "GET /v1/businesses/b1": [json(200, business), json(200, business), always(() => json(200, london))],
      [TZ_HISTORY]: [always(() => page([]))],
      [TZ_CHANGE]: [apiError(409, "ConfirmationRequired", { affectedBookings: [one] }), json(200, london)],
    });
    renderApp("/business/time-zone");
    const user = await chooseLondon();

    const confirm = await screen.findByRole("region", {
      name: "Changing the time zone to Europe/London cancels these bookings, which would fall outside availability:",
    });
    expect(within(confirm).getByRole("listitem")).toHaveTextContent(
      "Tuesday 1 December 2026, 09:00-10:00 America/New_York (UTC-05:00) " +
        "(Tuesday 1 December 2026, 14:00-15:00 Europe/London (UTC+00:00)) with Sam Staff",
    );
    expect(confirm).toHaveTextContent("Their customers and staff will be told.");
    expect(confirm).not.toHaveTextContent("The list has changed");
    await user.click(within(confirm).getByRole("button", { name: "Change and cancel 1 booking" }));

    expect(await findStatus()).toHaveTextContent("The time zone is now Europe/London.");
    expect(api.calls(TZ_CHANGE)[1]!.body).toEqual({
      timeZone: "Europe/London",
      confirm: { affectedBookingIds: ["bk1"] },
    });
  });

  it("R6: changes nothing when the owner keeps the current zone", async () => {
    const api = ownerApi({
      [TZ_HISTORY]: [always(() => page([]))],
      [TZ_CHANGE]: [
        apiError(409, "ConfirmationRequired", {
          affectedBookings: [affected("bk1", "2026-12-01T14:00:00Z", "2026-12-01T15:00:00Z")],
        }),
      ],
    });
    renderApp("/business/time-zone");
    const user = await chooseLondon();

    await user.click(await screen.findByRole("button", { name: "Keep the current time zone" }));

    expect(screen.queryByRole("button", { name: /Change and cancel/ })).not.toBeInTheDocument();
    expect(api.calls(TZ_CHANGE)).toHaveLength(1);
    expect(screen.getByText("Current time zone: America/New_York")).toBeInTheDocument();
  });

  it("R6: shows the new list, saying it changed, when the API answers with a different one", async () => {
    const a = affected("bk1", "2026-12-01T14:00:00Z", "2026-12-01T15:00:00Z");
    const b = affected("bk2", "2026-12-02T14:00:00Z", "2026-12-02T15:00:00Z", "s1");
    const api = ownerApi({
      [TZ_HISTORY]: [always(() => page([]))],
      [TZ_CHANGE]: [
        apiError(409, "ConfirmationRequired", { affectedBookings: [a] }),
        apiError(409, "ConfirmationRequired", { affectedBookings: [a, b] }),
      ],
    });
    renderApp("/business/time-zone");
    const user = await chooseLondon();
    await user.click(await screen.findByRole("button", { name: "Change and cancel 1 booking" }));

    expect(await screen.findByText("The list has changed since you last looked.")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Change and cancel 2 bookings" })).toBeInTheDocument();
    expect(api.calls(TZ_CHANGE)[1]!.body).toEqual({
      timeZone: "Europe/London",
      confirm: { affectedBookingIds: ["bk1"] },
    });
  });

  it("lists past changes newest first, marking the viewer's own, with Show more", async () => {
    ownerApi({
      [TZ_HISTORY]: [
        always(() => page([change("c2", "America/Chicago", "America/New_York", "2026-11-23T14:00:00Z")], "n2")),
      ],
      [`${TZ_HISTORY}&cursor=n2`]: [
        page([change("c1", "America/New_York", "America/Chicago", "2026-11-20T14:00:00Z", "u7")]),
      ],
    });
    renderApp("/business/time-zone");
    const user = userEvent.setup();

    expect(await screen.findByRole("listitem")).toHaveTextContent(
      "Monday 23 November 2026, 09:00 America/New_York (UTC-05:00): America/Chicago to America/New_York, by you",
    );
    await user.click(screen.getByRole("button", { name: "Show more" }));

    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2));
    expect(screen.getAllByRole("listitem")[1]).toHaveTextContent(
      "Friday 20 November 2026, 09:00 America/New_York (UTC-05:00): America/New_York to America/Chicago",
    );
    expect(screen.getAllByRole("listitem")[1]).not.toHaveTextContent("by you");
  });

  it("has no accessibility violations, with the confirmation open", async () => {
    ownerApi({
      [TZ_HISTORY]: [always(() => page([change("c1", "America/Chicago", "America/New_York", "2026-11-23T14:00:00Z")]))],
      [TZ_CHANGE]: [
        apiError(409, "ConfirmationRequired", {
          affectedBookings: [affected("bk1", "2026-12-01T14:00:00Z", "2026-12-01T15:00:00Z")],
        }),
      ],
    });
    const { container } = renderApp("/business/time-zone");
    await chooseLondon();
    await screen.findByRole("button", { name: "Change and cancel 1 booking" });

    await expectNoAxeViolations(container);
  });
});

describe("services", () => {
  it("lists the services with Edit links and Add a service", async () => {
    ownerApi({ [SERVICES]: [always(() => page([haircut]))] });
    renderApp("/business/services");

    expect(await screen.findByRole("heading", { level: 1, name: "Services" })).toBeInTheDocument();
    const item = screen.getByRole("listitem");
    expect(item).toHaveTextContent("Haircut");
    expect(item).toHaveTextContent("Duration: 1 hour");
    expect(item).toHaveTextContent("Buffers: 10 minutes before, 5 minutes after");
    expect(item).toHaveTextContent("Price: 45.00");
    expect(within(item).getByRole("link", { name: "Edit Haircut" })).toHaveAttribute("href", "/business/services/svc1");
    expect(screen.getByRole("link", { name: "Add a service" })).toHaveAttribute("href", "/business/services/new");
  });

  it("says when there are no services yet", async () => {
    ownerApi({ [SERVICES]: [always(() => page([]))] });
    renderApp("/business/services");

    expect(await screen.findByText("No services yet. Add one so customers can book.")).toBeInTheDocument();
  });

  it("adds a service and goes back to the list, saying staff must be assigned", async () => {
    const beard = {
      ...haircut,
      id: "svc2",
      name: "Beard trim",
      description: "Shape and trim.",
      durationMinutes: 45,
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 5,
      price: "30.00",
    };
    const api = ownerApi({
      [SERVICES]: [always(() => page([beard, haircut]))],
      [CREATE_SERVICE]: [json(201, beard)],
    });
    const { url } = renderApp("/business/services");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("link", { name: "Add a service" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Add a service" })).toBeInTheDocument();
    expect(screen.getByLabelText("Buffer before (minutes)")).toHaveValue(0);
    expect(screen.getByLabelText("Buffer after (minutes)")).toHaveValue(0);
    await user.type(screen.getByLabelText("Name"), "Beard trim");
    await user.type(screen.getByLabelText("Description"), "Shape and trim.");
    await user.type(screen.getByLabelText("Duration (minutes)"), "45");
    await user.clear(screen.getByLabelText("Buffer after (minutes)"));
    await user.type(screen.getByLabelText("Buffer after (minutes)"), "5");
    await user.type(screen.getByLabelText("Price"), "30.00");
    await user.click(screen.getByRole("button", { name: "Add service" }));

    expect(await findStatus()).toHaveTextContent(
      "Beard trim has been added. Customers can book it once staff are assigned to it.",
    );
    expect(url()).toBe("/business/services");
    expect(api.calls(CREATE_SERVICE)[0]!.body).toEqual({
      name: "Beard trim",
      description: "Shape and trim.",
      durationMinutes: 45,
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 5,
      price: "30.00",
    });
  });

  it("leaves out an empty description when adding", async () => {
    const api = ownerApi({
      [CREATE_SERVICE]: [apiError(400, "ValidationFailed", { fields: { durationMinutes: "Is required." } })],
    });
    renderApp("/business/services/new");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Name"), "Beard trim");

    await user.click(screen.getByRole("button", { name: "Add service" }));

    const duration = screen.getByLabelText("Duration (minutes)");
    await waitFor(() => expect(duration).toHaveAccessibleDescription("Is required."));
    await vi.waitFor(() => expect(duration).toHaveFocus());
    expect(api.calls(CREATE_SERVICE)[0]!.body).not.toHaveProperty("description");
    expect(api.calls(CREATE_SERVICE)[0]!.body).toMatchObject({ durationMinutes: "" });
  });

  it("edits only the changed fields, clearing the description with null", async () => {
    const api = ownerApi({
      [SERVICES]: [always(() => page([haircut]))],
      [UPDATE_SERVICE]: [json(200, { ...haircut, description: null, price: "50.00" })],
    });
    const { url } = renderApp("/business/services/svc1");
    const user = userEvent.setup();

    expect(await screen.findByRole("heading", { level: 1, name: "Edit Haircut" })).toBeInTheDocument();
    expect(screen.getByText("Changes to duration or buffers apply to new bookings only.")).toBeInTheDocument();
    await user.clear(screen.getByLabelText("Description"));
    await user.clear(screen.getByLabelText("Price"));
    await user.type(screen.getByLabelText("Price"), "50.00");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await findStatus()).toHaveTextContent("Your changes to Haircut have been saved.");
    expect(url()).toBe("/business/services");
    expect(api.calls(UPDATE_SERVICE)[0]!.body).toEqual({ description: null, price: "50.00" });
  });

  it("says there is nothing to save when nothing changed", async () => {
    const api = ownerApi();
    renderApp("/business/services/svc1");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Save" }));

    expect(await findStatus()).toHaveTextContent("There are no changes to save.");
    expect(api.calls(UPDATE_SERVICE)).toHaveLength(0);
  });

  it("has no accessibility violations on the list and the form", async () => {
    ownerApi({ [SERVICES]: [always(() => page([haircut]))] });
    const { container, router } = renderApp("/business/services");
    await screen.findByRole("link", { name: "Edit Haircut" });
    await expectNoAxeViolations(container);

    await router.navigate("/business/services/svc1");
    await screen.findByRole("heading", { level: 1, name: "Edit Haircut" });
    await expectNoAxeViolations(container);
  });
});
