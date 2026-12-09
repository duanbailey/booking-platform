import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "../test/axe";
import { always, apiError, json } from "../test/api";
import { customerApi, haircut, KEYS, NOW, ownerApi, page } from "../test/world";
import { routes } from "./routes";
import { findStatus } from "../test/status";

// T39: the owner manages staff. Stories "Owner adds staff", "Owner removes staff" (R6, reason StaffRemoved) and
// "Owner assigns staff to services" (specs/02-requirements.md); getStaff, addStaff, removeStaff, setStaffServices and
// resendInvite (specs/04-api.openapi.yaml); screens and wording in specs/09-ui.md "Staff".

const ADD = "POST /v1/businesses/b1/staff";
const SERVICES = "GET /v1/businesses/b1/services?limit=200";
const GET_SAM = "GET /v1/staff/s2";
const SET_SAM = "PUT /v1/staff/s2/services";
const REMOVE_SAM = "POST /v1/staff/s2/remove";
const RESEND_SAM = "POST /v1/users/u2/resend-invite";

const beard = { ...haircut, id: "svc2", name: "Beard trim" };
const sam = {
  staffId: "s2",
  businessId: "b1",
  userId: "u2",
  name: "Sam Staff",
  removedAt: null,
  email: "sam@example.test",
  invitePending: true,
  serviceIds: ["svc1"],
};
const affected = (id: string, startUtc: string, endUtc: string) => ({ bookingId: id, staffId: "s2", startUtc, endUtc });

function renderApp(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const view = render(<RouterProvider router={router} />);
  const url = () => router.state.location.pathname + router.state.location.search;
  return { router, url, ...view };
}

/** The owner, with Sam's page and the business's two services answered every time, and `extra`. */
function samApi(extra: Parameters<typeof ownerApi>[0] = {}, details: Record<string, unknown> = {}) {
  return ownerApi({
    [GET_SAM]: [always(() => json(200, { ...sam, ...details }))],
    [SERVICES]: [always(() => page([beard, haircut]))],
    ...extra,
  });
}

/** How many times "METHOD /path" was fetched. */
const fetchCount = (key: string) =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([url, init]) => `${(init as RequestInit | undefined)?.method ?? "GET"} ${String(url)}` === key)
    .length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("home", () => {
  it("links the owner to the staff list", async () => {
    ownerApi();
    renderApp("/home");

    const section = (await screen.findByRole("heading", { level: 2, name: "Owner" })).closest("section")!;
    expect(within(section).getByRole("link", { name: "Staff" })).toHaveAttribute("href", "/business/staff");
  });
});

describe("staff list", () => {
  it("lists the staff by name, each linking to their page", async () => {
    ownerApi();
    renderApp("/business/staff");

    expect(await screen.findByRole("heading", { level: 1, name: "Staff" })).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Staff members" });
    const links = within(list)
      .getAllByRole("link")
      .map((l) => [l.textContent, l.getAttribute("href")]);
    expect(links).toEqual([
      ["Olive Owner", "/business/staff/s1"],
      ["Sam Staff", "/business/staff/s2"],
    ]);
  });

  it("says when there are no staff yet", async () => {
    ownerApi({ [KEYS.STAFF]: [always(() => page([]))] });
    renderApp("/business/staff");

    expect(
      await screen.findByText("No staff yet. Add someone, or yourself, so customers can book."),
    ).toBeInTheDocument();
  });

  it("adds a staff member and opens their page to choose services", async () => {
    const ann = { staffId: "s3", businessId: "b1", userId: "u3", name: "Ann Account", removedAt: null };
    const api = ownerApi({
      [ADD]: [json(201, ann)],
      "GET /v1/staff/s3": [
        always(() => json(200, { ...ann, email: "ann@example.test", invitePending: false, serviceIds: [] })),
      ],
      [SERVICES]: [always(() => page([haircut]))],
    });
    const { url } = renderApp("/business/staff");
    const user = userEvent.setup();

    expect(
      await screen.findByText("Adding someone you removed before brings back their services and hours."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveAccessibleDescription(
      "If they already have an account, their own name is kept.",
    );
    await user.type(screen.getByLabelText("Name"), "Ann Typed");
    await user.type(screen.getByLabelText("Email"), "ann@example.test");
    await user.click(screen.getByRole("button", { name: "Add" }));

    // The name the API answers: an existing account keeps its own.
    expect(await findStatus()).toHaveTextContent("Ann Account has been added. Choose the services they perform.");
    expect(url()).toBe("/business/staff/s3");
    expect(api.calls(ADD)[0]!.body).toEqual({ name: "Ann Typed", email: "ann@example.test" });
  });

  it("adds the owner themselves, so they can take bookings", async () => {
    const olive = { staffId: "s1", businessId: "b1", userId: "u1", name: "Olive Owner", removedAt: null };
    const api = ownerApi({
      [KEYS.STAFF]: [always(() => page([]))],
      [ADD]: [json(201, olive)],
      "GET /v1/staff/s1": [
        always(() => json(200, { ...olive, email: "olive@example.test", invitePending: false, serviceIds: [] })),
      ],
      [SERVICES]: [always(() => page([haircut]))],
    });
    const { url } = renderApp("/business/staff");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Name"), "Olive Owner");
    await user.type(screen.getByLabelText("Email"), "olive@example.test");

    await user.click(screen.getByRole("button", { name: "Add" }));

    expect(await findStatus()).toHaveTextContent("Olive Owner has been added. Choose the services they perform.");
    expect(url()).toBe("/business/staff/s1");
    expect(screen.queryByRole("button", { name: "Resend invite" })).not.toBeInTheDocument();
    expect(api.calls(ADD)[0]!.body).toEqual({ name: "Olive Owner", email: "olive@example.test" });
  });

  it("says when the person is already staff, next to Email", async () => {
    ownerApi({ [ADD]: [apiError(409, "AlreadyStaff")] });
    renderApp("/business/staff");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Name"), "Sam");
    const email = screen.getByLabelText("Email");
    await user.type(email, "sam@example.test");

    await user.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(email).toHaveAccessibleDescription("That person is already staff in Cut & Dry."));
    expect(email).toHaveAttribute("aria-invalid", "true");
    await vi.waitFor(() => expect(email).toHaveFocus());
  });

  it("shows the API's field errors next to the fields", async () => {
    ownerApi({
      [ADD]: [apiError(400, "ValidationFailed", { fields: { name: "Is required.", email: "Is not a valid email." } })],
    });
    renderApp("/business/staff");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Add" }));

    await waitFor(() =>
      expect(screen.getByLabelText("Name")).toHaveAccessibleDescription(
        "If they already have an account, their own name is kept. Is required.",
      ),
    );
    expect(screen.getByLabelText("Email")).toHaveAccessibleDescription("Is not a valid email.");
    await vi.waitFor(() => expect(screen.getByLabelText("Name")).toHaveFocus());
  });

  it("shows the removal message on return", async () => {
    samApi({ [REMOVE_SAM]: [json(200, { ...sam, removedAt: NOW })] });
    const { url } = renderApp("/business/staff/s2");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Remove Sam Staff" }));

    await user.click(
      within(screen.getByRole("region", { name: /^Remove Sam Staff from Cut & Dry\?/ })).getByRole("button", {
        name: "Remove Sam Staff",
      }),
    );

    expect(await findStatus()).toHaveTextContent("Sam Staff has been removed.");
    expect(url()).toBe("/business/staff");
  });

  it("isn't there for a user who doesn't own a business", async () => {
    customerApi();
    renderApp("/business/staff");

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't find what you were looking for.");
  });

  it("has no accessibility violations", async () => {
    ownerApi({ [ADD]: [apiError(409, "AlreadyStaff")] });
    const { container } = renderApp("/business/staff");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Add" }));
    await screen.findByText("That person is already staff in Cut & Dry.");

    await expectNoAxeViolations(container);
  });
});

describe("staff member", () => {
  it("shows the email, the pending invite and the services they perform", async () => {
    samApi();
    renderApp("/business/staff/s2");

    expect(await screen.findByRole("heading", { level: 1, name: "Sam Staff" })).toBeInTheDocument();
    expect(screen.getByText("Email: sam@example.test")).toBeInTheDocument();
    expect(screen.getByText("Sam Staff hasn't set a password yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All staff" })).toHaveAttribute("href", "/business/staff");
    const services = screen.getByRole("group", { name: "Services" });
    expect(within(services).getByRole("checkbox", { name: "Beard trim" })).not.toBeChecked();
    expect(within(services).getByRole("checkbox", { name: "Haircut" })).toBeChecked();
  });

  it("resends the invite", async () => {
    const api = samApi({ [RESEND_SAM]: [new Response(null, { status: 204 })] });
    renderApp("/business/staff/s2");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Resend invite" }));

    expect(await findStatus()).toHaveTextContent("A new invite has been sent to sam@example.test.");
    expect(api.calls(RESEND_SAM)).toHaveLength(1);
  });

  it("says when the password has been set meanwhile, and stops offering the resend", async () => {
    samApi({
      [GET_SAM]: [json(200, sam), always(() => json(200, { ...sam, invitePending: false }))],
      [RESEND_SAM]: [apiError(422, "InviteNotPending")],
    });
    renderApp("/business/staff/s2");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Resend invite" }));

    expect(await findStatus()).toHaveTextContent("Sam Staff has already set their password.");
    await waitFor(() => expect(fetchCount(GET_SAM)).toBe(2)); // reloaded: the invite is no longer pending
    expect(await findStatus()).toHaveTextContent("Sam Staff has already set their password.");
    expect(screen.queryByRole("button", { name: "Resend invite" })).not.toBeInTheDocument();
    expect(screen.queryByText("Sam Staff hasn't set a password yet.")).not.toBeInTheDocument();
  });

  it("shows the shared error when the resend fails otherwise", async () => {
    samApi({ [RESEND_SAM]: [apiError(429, "RequestRejected")] });
    renderApp("/business/staff/s2");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Resend invite" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Too many attempts. Please wait a minute and try again.",
    );
  });

  it("offers no resend once the password is set", async () => {
    samApi({}, { invitePending: false });
    renderApp("/business/staff/s2");

    await screen.findByRole("heading", { level: 1, name: "Sam Staff" });
    expect(screen.queryByRole("button", { name: "Resend invite" })).not.toBeInTheDocument();
    expect(screen.queryByText(/hasn't set a password/)).not.toBeInTheDocument();
  });

  it("saves the services they perform", async () => {
    const api = samApi({ [SET_SAM]: [json(200, { serviceIds: ["svc2", "svc1"] })] });
    renderApp("/business/staff/s2");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("checkbox", { name: "Beard trim" }));
    await user.click(screen.getByRole("button", { name: "Save services" }));

    expect(await findStatus()).toHaveTextContent("Sam Staff's services have been saved.");
    expect(api.calls(SET_SAM)[0]!.body).toEqual({ serviceIds: ["svc2", "svc1"] });
  });

  it("keeps the saved message when the page reloads with the new services", async () => {
    samApi({
      [GET_SAM]: [json(200, sam), always(() => json(200, { ...sam, serviceIds: ["svc2", "svc1"] }))],
      [SET_SAM]: [json(200, { serviceIds: ["svc2", "svc1"] })],
    });
    renderApp("/business/staff/s2");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("checkbox", { name: "Beard trim" }));

    await user.click(screen.getByRole("button", { name: "Save services" }));

    expect(await findStatus()).toHaveTextContent("Sam Staff's services have been saved.");
    await waitFor(() => expect(fetchCount(GET_SAM)).toBe(2)); // reloaded after the save
    expect(await findStatus()).toHaveTextContent("Sam Staff's services have been saved.");
    expect(screen.getByRole("checkbox", { name: "Beard trim" })).toBeChecked();
  });

  it("starts afresh on another staff member's page", async () => {
    const olive = {
      ...sam,
      staffId: "s1",
      userId: "u1",
      name: "Olive Owner",
      email: "olive@example.test",
      invitePending: false,
      serviceIds: [],
    };
    samApi({
      "GET /v1/staff/s1": [always(() => json(200, olive))],
      [SET_SAM]: [json(200, { serviceIds: ["svc2", "svc1"] })],
    });
    const { router } = renderApp("/business/staff/s2");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("checkbox", { name: "Beard trim" }));
    await user.click(screen.getByRole("button", { name: "Save services" }));
    await findStatus();

    await router.navigate("/business/staff/s1");

    expect(await screen.findByRole("heading", { level: 1, name: "Olive Owner" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Beard trim" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Haircut" })).not.toBeChecked();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("removes every service when none is ticked", async () => {
    const api = samApi({ [SET_SAM]: [json(200, { serviceIds: [] })] });
    renderApp("/business/staff/s2");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("checkbox", { name: "Haircut" }));
    await user.click(screen.getByRole("button", { name: "Save services" }));

    await findStatus();
    expect(api.calls(SET_SAM)[0]!.body).toEqual({ serviceIds: [] });
  });

  it("says there is nothing to save when the services didn't change", async () => {
    const api = samApi();
    renderApp("/business/staff/s2");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Save services" }));

    expect(await findStatus()).toHaveTextContent("There are no changes to save.");
    expect(api.calls(SET_SAM)).toHaveLength(0);
  });

  it("shows the API's error about the services", async () => {
    samApi({
      [SET_SAM]: [
        apiError(400, "ValidationFailed", {
          fields: { serviceIds: "Every service must exist in the staff member's business." },
        }),
      ],
    });
    renderApp("/business/staff/s2");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("checkbox", { name: "Beard trim" }));
    await user.click(screen.getByRole("button", { name: "Save services" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Every service must exist in the staff member's business.",
    );
  });

  it("shows the shared error when saving the services fails otherwise", async () => {
    samApi({ [SET_SAM]: [apiError(403, "Forbidden")] });
    renderApp("/business/staff/s2");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("checkbox", { name: "Beard trim" }));
    await user.click(screen.getByRole("button", { name: "Save services" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("You don't have permission to do that.");
  });

  it("points to adding a service when the business has none", async () => {
    samApi({ [SERVICES]: [always(() => page([]))] }, { serviceIds: [] });
    renderApp("/business/staff/s2");

    expect(await screen.findByText(/Add a service first\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add a service" })).toHaveAttribute("href", "/business/services/new");
    expect(screen.queryByRole("button", { name: "Save services" })).not.toBeInTheDocument();
  });

  it("asks before removing, and changes nothing when the owner keeps them", async () => {
    const api = samApi();
    renderApp("/business/staff/s2");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Remove Sam Staff" }));
    const ask = screen.getByRole("region", { name: /^Remove Sam Staff from Cut & Dry\?/ });
    await vi.waitFor(() => expect(within(ask).getByText(/^Remove Sam Staff from Cut & Dry\?/)).toHaveFocus());
    expect(ask).toHaveTextContent(
      "Remove Sam Staff from Cut & Dry? They will no longer be offered for bookings. " +
        "You can add them again later with the same email.",
    );
    await user.click(within(ask).getByRole("button", { name: "Keep Sam Staff" }));

    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove Sam Staff" })).toBeInTheDocument();
    expect(api.calls(REMOVE_SAM)).toHaveLength(0);
  });

  it("removes a member with no upcoming bookings without a confirmation body", async () => {
    const api = samApi({ [REMOVE_SAM]: [json(200, { ...sam, removedAt: NOW })] });
    renderApp("/business/staff/s2");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Remove Sam Staff" }));

    await user.click(within(screen.getByRole("region")).getByRole("button", { name: "Remove Sam Staff" }));

    await screen.findByText("Sam Staff has been removed.");
    expect(api.calls(REMOVE_SAM)[0]!.body).toBeUndefined();
  });

  it("R6: lists the bookings removal would cancel, and removes on confirmation", async () => {
    const one = affected("bk1", "2026-12-01T14:00:00Z", "2026-12-01T15:00:00Z");
    const api = samApi({
      [REMOVE_SAM]: [
        apiError(409, "ConfirmationRequired", { affectedBookings: [one] }),
        json(200, { ...sam, removedAt: NOW }),
      ],
    });
    const { url } = renderApp("/business/staff/s2");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Remove Sam Staff" }));
    await user.click(within(screen.getByRole("region")).getByRole("button", { name: "Remove Sam Staff" }));

    const confirm = await screen.findByRole("region", {
      name: "Removing Sam Staff cancels these bookings, which have not started:",
    });
    expect(within(confirm).getByRole("listitem")).toHaveTextContent(
      "Tuesday 1 December 2026, 09:00-10:00 America/New_York (UTC-05:00)",
    );
    expect(confirm).toHaveTextContent("Their customers will be told.");
    expect(confirm).not.toHaveTextContent("The list has changed");
    await user.click(within(confirm).getByRole("button", { name: "Remove and cancel 1 booking" }));

    expect(await findStatus()).toHaveTextContent("Sam Staff has been removed.");
    expect(url()).toBe("/business/staff");
    expect(api.calls(REMOVE_SAM)[1]!.body).toEqual({ confirm: { affectedBookingIds: ["bk1"] } });
  });

  it("R6: changes nothing when the owner keeps them at the confirmation", async () => {
    const api = samApi({
      [REMOVE_SAM]: [
        apiError(409, "ConfirmationRequired", {
          affectedBookings: [affected("bk1", "2026-12-01T14:00:00Z", "2026-12-01T15:00:00Z")],
        }),
      ],
    });
    renderApp("/business/staff/s2");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Remove Sam Staff" }));
    await user.click(within(screen.getByRole("region")).getByRole("button", { name: "Remove Sam Staff" }));
    // The ask panel has a "Keep Sam Staff" too: wait for the confirm step before choosing (flaked in CI, 2026-11-30).
    const confirm = (
      await screen.findByText("Removing Sam Staff cancels these bookings, which have not started:")
    ).closest("section")!;

    await user.click(within(confirm).getByRole("button", { name: "Keep Sam Staff" }));

    await waitFor(() => expect(screen.queryByRole("region")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Remove Sam Staff" })).toBeInTheDocument();
    expect(api.calls(REMOVE_SAM)).toHaveLength(1);
  });

  it("R6: shows the new list, saying it changed, when the API answers with a different one", async () => {
    const a = affected("bk1", "2026-12-01T14:00:00Z", "2026-12-01T15:00:00Z");
    const b = affected("bk2", "2026-12-02T14:00:00Z", "2026-12-02T15:00:00Z");
    const api = samApi({
      [REMOVE_SAM]: [
        apiError(409, "ConfirmationRequired", { affectedBookings: [a] }),
        apiError(409, "ConfirmationRequired", { affectedBookings: [a, b] }),
      ],
    });
    renderApp("/business/staff/s2");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Remove Sam Staff" }));
    await user.click(within(screen.getByRole("region")).getByRole("button", { name: "Remove Sam Staff" }));
    await user.click(await screen.findByRole("button", { name: "Remove and cancel 1 booking" }));

    expect(await screen.findByText("The list has changed since you last looked.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove and cancel 2 bookings" })).toBeInTheDocument();
    expect(api.calls(REMOVE_SAM)[1]!.body).toEqual({ confirm: { affectedBookingIds: ["bk1"] } });
  });

  it("shows the shared error when removing fails", async () => {
    samApi({ [REMOVE_SAM]: [apiError(500, "InternalError")] });
    renderApp("/business/staff/s2");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Remove Sam Staff" }));

    await user.click(within(screen.getByRole("region")).getByRole("button", { name: "Remove Sam Staff" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong on our side. Please try again.");
  });

  it("says a removed member was removed, offering neither removal nor a resend", async () => {
    samApi({}, { removedAt: "2026-11-20T15:00:00Z" });
    renderApp("/business/staff/s2");

    expect(
      await screen.findByText(
        "Sam Staff was removed from Cut & Dry. To bring them back, add them again with their email.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove Sam Staff" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Resend invite" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save services" })).toBeInTheDocument();
  });

  it("says so when the staff member doesn't exist", async () => {
    ownerApi({ "GET /v1/staff/nope": [apiError(404, "NotFound")], [SERVICES]: [always(() => page([haircut]))] });
    renderApp("/business/staff/nope");

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't find what you were looking for.");
  });

  it("isn't there for a user who doesn't own a business", async () => {
    customerApi();
    renderApp("/business/staff/s2");

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't find what you were looking for.");
  });

  it("has no accessibility violations, with the R6 confirmation open", async () => {
    samApi({
      [REMOVE_SAM]: [
        apiError(409, "ConfirmationRequired", {
          affectedBookings: [affected("bk1", "2026-12-01T14:00:00Z", "2026-12-01T15:00:00Z")],
        }),
      ],
    });
    const { container } = renderApp("/business/staff/s2");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Remove Sam Staff" }));
    await expectNoAxeViolations(container);
    await user.click(within(screen.getByRole("region")).getByRole("button", { name: "Remove Sam Staff" }));
    await screen.findByRole("button", { name: "Remove and cancel 1 booking" });

    await expectNoAxeViolations(container);
  });
});
