import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "../test/axe";
import { always, apiError, json } from "../test/api";
import { booking, customerApi, NOW, ownerApi, page, staffApi } from "../test/world";
import { routes } from "./routes";

// T41: the business's bookings for staff (their own) and the owner (all, filterable by staff member):
// listBusinessBookings in specs/04-api.openapi.yaml, the "Who can do what" table in specs/07-nfr.md; screens and
// wording in specs/09-ui.md "Bookings".

const NOW_Q = "2026-11-30T12%3A00%3A00.000Z";
const UPCOMING = `GET /v1/businesses/b1/bookings?from=${NOW_Q}&limit=50`;
const SAMS = `GET /v1/businesses/b1/bookings?staffId=s2&from=${NOW_Q}&limit=50`;

const olives = booking("bk1", "2026-12-01T14:00:00Z", "2026-12-01T15:00:00Z");
const sams = booking("bk2", "2026-12-02T15:00:00Z", "2026-12-02T16:00:00Z", {
  staffId: "s2",
  customer: { userId: "u8", name: "Dan Diner", email: "dan@example.test", timeZone: "Europe/London" },
});
const cancelled = booking("bk3", "2026-12-03T15:00:00Z", "2026-12-03T16:00:00Z", {
  staffId: "s2",
  status: "Cancelled",
  cancelledAt: "2026-11-29T10:00:00Z",
  cancellationReason: "CustomerCancelled",
});
const byReason = (id: string, cancellationReason: string) => ({ ...cancelled, id, cancellationReason });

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

describe("the owner's bookings", () => {
  it("lists every upcoming booking with its service, staff, customer and time", async () => {
    ownerApi({ [UPCOMING]: [always(() => page([olives, sams]))] });
    renderApp("/manage/b1/bookings");

    expect(await screen.findByRole("heading", { level: 1, name: "All bookings" })).toBeInTheDocument();
    const items = within(screen.getByRole("list", { name: "Bookings" })).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("Haircut with Olive Owner for Cara Customer");
    expect(items[0]).toHaveTextContent("Tuesday 1 December 2026, 09:00-10:00 America/New_York (UTC-05:00)");
    expect(items[1]).toHaveTextContent("Haircut with Sam Staff for Dan Diner");
    expect(within(items[1]!).getByRole("link", { name: /^View/ })).toHaveAttribute("href", "/manage/bookings/bk2");
  });

  it("marks cancelled bookings by who cancelled them and why", async () => {
    ownerApi({
      [UPCOMING]: [
        always(() =>
          page([
            cancelled,
            byReason("b5", "BusinessCancelled"),
            byReason("b6", "TimeOff"),
            byReason("b7", "AvailabilityChanged"),
            byReason("b8", "StaffRemoved"),
            byReason("b9", "ServiceRemoved"),
          ]),
        ),
      ],
    });
    renderApp("/manage/b1/bookings");

    const items = await screen.findAllByRole("listitem");
    expect(items.map((i) => i.querySelector("p:nth-of-type(3)")?.textContent)).toEqual([
      "Cancelled by the customer",
      "Cancelled by Cut & Dry",
      "Cancelled by Cut & Dry (time off)",
      "Cancelled by Cut & Dry (availability changed)",
      "Cancelled by Cut & Dry (staff removed)",
      "Cancelled by Cut & Dry (service removed)",
    ]);
  });

  it("R2: shows the customer's time when their zone differs", async () => {
    ownerApi({ [UPCOMING]: [always(() => page([olives, sams]))] });
    renderApp("/manage/b1/bookings");

    const items = await screen.findAllByRole("listitem");
    expect(items[0]).not.toHaveTextContent("Customer's time");
    expect(items[1]).toHaveTextContent(
      "Customer's time: Wednesday 2 December 2026, 15:00-16:00 Europe/London (UTC+00:00)",
    );
  });

  it("filters by staff member", async () => {
    const api = ownerApi({ [UPCOMING]: [always(() => page([olives, sams]))], [SAMS]: [always(() => page([sams]))] });
    const { url } = renderApp("/manage/b1/bookings");
    const user = userEvent.setup();

    const filter = await screen.findByLabelText("Staff");
    expect([...(filter as HTMLSelectElement).options].map((o) => o.text)).toEqual([
      "Everyone",
      "Olive Owner",
      "Sam Staff",
    ]);
    await user.selectOptions(filter, "Sam Staff");
    await user.click(screen.getByRole("button", { name: "Show" }));

    expect(await screen.findByText(/Haircut with Sam Staff/)).toBeInTheDocument();
    expect(screen.queryByText(/Haircut with Olive Owner/)).not.toBeInTheDocument();
    expect(url()).toBe("/manage/b1/bookings?staff=s2");
    expect(api.calls(SAMS)).toHaveLength(1);
    expect(screen.getByLabelText("Staff")).toHaveValue("s2");
  });

  it("shows past bookings on request, keeping the filter", async () => {
    const pastSams = `GET /v1/businesses/b1/bookings?staffId=s2&to=${NOW_Q}&limit=50`;
    ownerApi({ [SAMS]: [always(() => page([sams]))], [pastSams]: [always(() => page([]))] });
    renderApp("/manage/b1/bookings?staff=s2");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("link", { name: "Past bookings" }));

    expect(await screen.findByText("No past bookings.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Upcoming bookings" })).toHaveAttribute(
      "href",
      "/manage/b1/bookings?staff=s2",
    );
  });

  it("says when there are none", async () => {
    ownerApi({ [UPCOMING]: [always(() => page([]))] });
    renderApp("/manage/b1/bookings");

    expect(await screen.findByText("No upcoming bookings.")).toBeInTheDocument();
  });

  it("shows more on request, and an error when more can't be loaded", async () => {
    const next = `GET /v1/businesses/b1/bookings?from=${NOW_Q}&limit=50&cursor=c2`;
    ownerApi({ [UPCOMING]: [always(() => page([olives], "c2"))], [next]: [page([sams], "c3")] });
    renderApp("/manage/b1/bookings");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Show more" }));
    expect(await screen.findByText(/Haircut with Sam Staff/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});

describe("a staff member's bookings", () => {
  it("lists their own bookings without a staff filter or staff names", async () => {
    staffApi({ [UPCOMING]: [always(() => page([sams]))] });
    renderApp("/manage/b1/bookings");

    expect(await screen.findByRole("heading", { level: 1, name: "Your bookings" })).toBeInTheDocument();
    expect(screen.getByRole("listitem")).toHaveTextContent("Haircut for Dan Diner");
    expect(screen.queryByLabelText("Staff")).not.toBeInTheDocument();
  });

  it("ignores a staff filter in the address", async () => {
    const api = staffApi({ [UPCOMING]: [always(() => page([sams]))] });
    renderApp("/manage/b1/bookings?staff=s1");

    await screen.findByRole("listitem");
    expect(api.calls(UPCOMING)).toHaveLength(1);
    expect(api.calls(`GET /v1/businesses/b1/bookings?staffId=s1&from=${NOW_Q}&limit=50`)).toHaveLength(0);
  });

  it("is the not-found page for a business they don't work at", async () => {
    const api = staffApi();
    renderApp("/manage/b2/bookings");

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't find what you were looking for.");
    expect(api.calls(`GET /v1/businesses/b2/bookings?from=${NOW_Q}&limit=50`)).toHaveLength(0);
  });

  it("is the not-found page for a customer", async () => {
    customerApi();
    renderApp("/manage/b1/bookings");

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't find what you were looking for.");
  });

  it("shows the API's refusal", async () => {
    staffApi({ [UPCOMING]: [apiError(403, "Forbidden")] });
    renderApp("/manage/b1/bookings");

    expect(await screen.findByRole("alert")).toHaveTextContent("You don't have permission to do that.");
  });
});

describe("links to bookings", () => {
  it("links a staff member to their bookings and booking for a customer from home", async () => {
    staffApi();
    renderApp("/home");

    const section = await screen.findByRole("region", { name: "Staff" });
    expect(within(section).getByRole("link", { name: "Your bookings" })).toHaveAttribute("href", "/manage/b1/bookings");
    expect(within(section).getByRole("link", { name: "Book for a customer" })).toHaveAttribute(
      "href",
      "/manage/b1/book",
    );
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
    expect(within(section).getByRole("link", { name: "Your bookings at Fade Street" })).toHaveAttribute(
      "href",
      "/manage/b2/bookings",
    );
    expect(within(section).getByRole("link", { name: "Book for a customer at Cut & Dry" })).toHaveAttribute(
      "href",
      "/manage/b1/book",
    );
  });

  it("links the owner to all bookings and booking for a customer from home", async () => {
    ownerApi();
    renderApp("/home");

    const section = await screen.findByRole("region", { name: "Owner" });
    expect(within(section).getByRole("link", { name: "All bookings" })).toHaveAttribute("href", "/manage/b1/bookings");
    expect(within(section).getByRole("link", { name: "Book for a customer" })).toHaveAttribute(
      "href",
      "/manage/b1/book",
    );
  });

  it("links the owner to a member's bookings from the member's page", async () => {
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
    ownerApi({
      "GET /v1/staff/s2": [always(() => json(200, sam))],
      "GET /v1/businesses/b1/services?limit=200": [always(() => page([]))],
    });
    renderApp("/business/staff/s2");

    expect(await screen.findByRole("link", { name: "Bookings" })).toHaveAttribute(
      "href",
      "/manage/b1/bookings?staff=s2",
    );
  });
});

describe("bookings accessibility", () => {
  it("has no violations", async () => {
    ownerApi({ [UPCOMING]: [always(() => page([olives, sams, cancelled]))] });
    const { container } = renderApp("/manage/b1/bookings");
    await screen.findAllByRole("listitem");

    await expectNoAxeViolations(container);
  });
});
