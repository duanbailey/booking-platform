import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "../test/axe";
import { always, apiError, json, me, mockApi, token, type Answer } from "../test/api";
import { business, customerApi, KEYS, NOW, ownerApi, page } from "../test/world";
import { routes } from "./routes";
import { findStatus } from "../test/status";

// T42: the admin's screens. Story "Admin creates an owner and their business" (specs/02-requirements.md); createOwner,
// listOwners (added for T42, 2026-11-30) and resendInvite (specs/04-api.openapi.yaml); an admin can create owners and
// resend an owner's invite, and nothing else (specs/07-nfr.md); screens and wording in specs/09-ui.md "Admin".

const LIST = "GET /v1/admin/owners?limit=50";
const CREATE = "POST /v1/admin/owners";
const RESEND_OLIVE = "POST /v1/users/u9/resend-invite";

const olive = {
  businessId: "b9",
  businessName: "Cut & Dry",
  ownerUserId: "u9",
  ownerName: "Olive Owner",
  ownerEmail: "olive@example.test",
  invitePending: true,
};
const pat = {
  businessId: "b8",
  businessName: "Pat's Pets",
  ownerUserId: "u8",
  ownerName: "Pat Owner",
  ownerEmail: "pat@example.test",
  invitePending: false,
};

/** An admin who is nothing else (Ada Admin, user u1), with `extra`. */
function adminApi(extra: Record<string, Answer[]> = {}) {
  return mockApi({ [KEYS.REFRESH]: [token("a1")], [KEYS.ME]: [me({ admin: true }, "Ada Admin")], ...extra });
}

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

describe("home", () => {
  it("links the admin to the owners list and the add form, and shows no other role", async () => {
    adminApi();
    renderApp("/home");

    const section = (await screen.findByRole("heading", { level: 2, name: "Admin" })).closest("section")!;
    expect(
      within(section).getByText("Create owners and their businesses, and resend their invites."),
    ).toBeInTheDocument();
    const links = within(section)
      .getAllByRole("link")
      .map((l) => [l.textContent, l.getAttribute("href")]);
    expect(links).toEqual([
      ["Owners", "/admin/owners"],
      ["Add an owner", "/admin/owners/new"],
    ]);
    // An admin who is nothing else sees only these (ADR 0012): no customer section or My bookings.
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Admin"]);
    expect(screen.queryByRole("link", { name: "My bookings" })).not.toBeInTheDocument();
  });
});

describe("owners list", () => {
  it("lists each business with its owner, newest first as the API answers", async () => {
    adminApi({ [LIST]: [page([olive, pat])] });
    renderApp("/admin/owners");

    expect(await screen.findByRole("heading", { level: 1, name: "Owners" })).toBeInTheDocument();
    const items = within(screen.getByRole("list", { name: "Businesses and owners" })).getAllByRole("listitem");
    expect(items.map((i) => i.querySelector("p")!.textContent)).toEqual([
      "Cut & Dry, owned by Olive Owner (olive@example.test)",
      "Pat's Pets, owned by Pat Owner (pat@example.test)",
    ]);
    expect(within(items[0]!).getByText("Olive Owner hasn't set a password yet.")).toBeInTheDocument();
    expect(within(items[1]!).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add an owner" })).toHaveAttribute("href", "/admin/owners/new");
    await expectNoAxeViolations(document.body);
  });

  it("says when there are no owners yet", async () => {
    adminApi({ [LIST]: [page([])] });
    renderApp("/admin/owners");

    expect(await screen.findByText("No owners yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add an owner" })).toBeInTheDocument();
  });

  it("shows more owners on request", async () => {
    const api = adminApi({ [LIST]: [page([olive], "c1")], [`${LIST}&cursor=c1`]: [page([pat])] });
    renderApp("/admin/owners");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Show more" }));

    expect(await screen.findByText("Pat's Pets, owned by Pat Owner (pat@example.test)")).toBeInTheDocument();
    expect(screen.getByText("Cut & Dry, owned by Olive Owner (olive@example.test)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
    expect(api.calls(`${LIST}&cursor=c1`)).toHaveLength(1);
  });

  it("resends a pending owner's invite", async () => {
    const api = adminApi({ [LIST]: [page([olive, pat])], [RESEND_OLIVE]: [new Response(null, { status: 204 })] });
    renderApp("/admin/owners");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Resend invite to olive@example.test" }));

    expect(await findStatus()).toHaveTextContent("A new invite has been sent to olive@example.test.");
    expect(api.calls(RESEND_OLIVE)).toHaveLength(1);
  });

  it("says when the owner has set their password meanwhile, and the button goes", async () => {
    adminApi({ [LIST]: [page([olive])], [RESEND_OLIVE]: [apiError(422, "InviteNotPending")] });
    renderApp("/admin/owners");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Resend invite to olive@example.test" }));

    expect(await findStatus()).toHaveTextContent("Olive Owner has already set their password.");
    expect(screen.queryByRole("button", { name: /Resend invite/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Olive Owner hasn't set a password yet.")).not.toBeInTheDocument();
  });

  it("shows other refusals of a resend with the shared wording", async () => {
    adminApi({ [LIST]: [page([olive])], [RESEND_OLIVE]: [apiError(404, "NotFound")] });
    renderApp("/admin/owners");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Resend invite to olive@example.test" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't find what you were looking for.");
    expect(screen.getByRole("button", { name: "Resend invite to olive@example.test" })).toBeInTheDocument();
  });

  it("is the not-found page for an owner who isn't an admin", async () => {
    const api = ownerApi();
    renderApp("/admin/owners");

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't find what you were looking for.");
    expect(api.calls(LIST)).toHaveLength(0);
  });

  it("is the not-found page for a customer", async () => {
    customerApi();
    renderApp("/admin/owners");

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't find what you were looking for.");
  });
});

describe("add an owner", () => {
  it("creates the owner and business, then shows the list with a message", async () => {
    const created = { ...business, id: "b9", name: "Cut & Dry", timeZone: "Europe/London" };
    const api = adminApi({ [CREATE]: [json(201, created)], [LIST]: [always(() => page([olive]))] });
    const { url } = renderApp("/admin/owners/new");
    const user = userEvent.setup();

    expect(await screen.findByRole("heading", { level: 1, name: "Add an owner" })).toBeInTheDocument();
    const zone = screen.getByLabelText("Time zone");
    expect(zone).toHaveValue(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(screen.getByLabelText("Owner name")).toHaveAccessibleDescription(
      "If they already have an account, their own name is kept.",
    );
    await expectNoAxeViolations(document.body);
    await user.type(screen.getByLabelText("Owner name"), "Olive Owner");
    await user.type(screen.getByLabelText("Owner email"), "olive@example.test");
    await user.type(screen.getByLabelText("Business name"), "Cut & Dry");
    await user.selectOptions(zone, "Europe/London");
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(await findStatus()).toHaveTextContent("Cut & Dry has been created. olive@example.test has been emailed.");
    expect(url()).toBe("/admin/owners");
    expect(api.calls(CREATE)[0]!.body).toEqual({
      ownerName: "Olive Owner",
      ownerEmail: "olive@example.test",
      businessName: "Cut & Dry",
      businessTimeZone: "Europe/London",
    });
  });

  it("says next to Owner email when that account already owns a business, and creates nothing", async () => {
    adminApi({ [CREATE]: [apiError(409, "AlreadyOwner")] });
    const { url } = renderApp("/admin/owners/new");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Owner name"), "Olive Owner");
    await user.type(screen.getByLabelText("Owner email"), "olive@example.test");
    await user.type(screen.getByLabelText("Business name"), "Cut & Dry");

    await user.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() =>
      expect(screen.getByLabelText("Owner email")).toHaveAccessibleDescription("That account already owns a business."),
    );
    await vi.waitFor(() => expect(screen.getByLabelText("Owner email")).toHaveFocus());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(url()).toBe("/admin/owners/new");
    // A retry after a lost response gets AlreadyOwner too, although the first attempt created it (gap review 2026-11-30).
    expect(screen.getByText(/If you just created it, it's in the/)).toHaveTextContent(
      "If you just created it, it's in the owners list.",
    );
    expect(screen.getByRole("link", { name: "owners list" })).toHaveAttribute("href", "/admin/owners");
  });

  it("doesn't point to the owners list for other refusals", async () => {
    adminApi({ [CREATE]: [apiError(400, "ValidationFailed", { fields: { ownerEmail: "Is not an email address." } })] });
    renderApp("/admin/owners/new");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Create" }));

    await waitFor(() =>
      expect(screen.getByLabelText("Owner email")).toHaveAccessibleDescription("Is not an email address."),
    );
    expect(screen.queryByText(/If you just created it/)).not.toBeInTheDocument();
  });

  it("shows the API's field errors next to their fields", async () => {
    adminApi({
      [CREATE]: [
        apiError(400, "ValidationFailed", {
          fields: { ownerName: "Is required.", businessTimeZone: "Is not a time zone." },
        }),
      ],
    });
    renderApp("/admin/owners/new");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Create" }));

    await waitFor(() =>
      expect(screen.getByLabelText("Owner name")).toHaveAccessibleDescription(
        "If they already have an account, their own name is kept. Is required.",
      ),
    );
    expect(screen.getByLabelText("Time zone")).toHaveAccessibleDescription("Is not a time zone.");
    await vi.waitFor(() => expect(screen.getByLabelText("Owner name")).toHaveFocus());
  });

  it("shows other refusals with the shared wording", async () => {
    adminApi({ [CREATE]: [apiError(403, "Forbidden")] });
    renderApp("/admin/owners/new");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Create" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("You don't have permission to do that.");
  });

  it("is the not-found page for someone who isn't an admin", async () => {
    ownerApi();
    renderApp("/admin/owners/new");

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't find what you were looking for.");
    expect(screen.queryByLabelText("Owner email")).not.toBeInTheDocument();
  });

  it("links back to the owners list", async () => {
    adminApi();
    renderApp("/admin/owners/new");

    expect(await screen.findByRole("link", { name: "Owners" })).toHaveAttribute("href", "/admin/owners");
  });
});
