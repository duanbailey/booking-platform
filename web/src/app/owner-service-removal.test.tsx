import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "../test/axe";
import { always, apiError, json } from "../test/api";
import { haircut, KEYS, NOW, ownerApi, page } from "../test/world";
import { routes } from "./routes";
import { findStatus } from "../test/status";

// T39a: story "Owner removes a service" (R6, reason ServiceRemoved; removeService in specs/04-api.openapi.yaml):
// Remove on the service's edit page, asked first, then the shared confirm step; wording in specs/09-ui.md "Services".

const REMOVE = "POST /v1/services/svc1/remove";
const SERVICES = "GET /v1/businesses/b1/services?limit=200";
const detail = { ...haircut, staff: [], removedAt: null };
const affected = (id: string, startUtc: string, endUtc: string, staffId = "s2") => ({
  bookingId: id,
  staffId,
  startUtc,
  endUtc,
});

function renderApp(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const view = render(<RouterProvider router={router} />);
  const url = () => router.state.location.pathname + router.state.location.search;
  return { router, url, ...view };
}

/** The owner on Haircut's edit page, with the services list answered for the way back, and `extra`. */
function serviceApi(extra: Parameters<typeof ownerApi>[0] = {}, over: Record<string, unknown> = {}) {
  return ownerApi({
    [KEYS.SERVICE]: [always(() => json(200, { ...detail, ...over }))],
    [SERVICES]: [always(() => page([]))],
    ...extra,
  });
}

async function askToRemove() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Remove Haircut" }));
  return user;
}

async function removeFromPanel() {
  const user = await askToRemove();
  await user.click(within(screen.getByRole("region")).getByRole("button", { name: "Remove Haircut" }));
  return user;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("removing a service", () => {
  it("asks first, and changes nothing when the owner keeps it", async () => {
    const api = serviceApi();
    renderApp("/business/services/svc1");
    const user = await askToRemove();

    const ask = screen.getByRole("region", { name: /^Remove Haircut\?/ });
    expect(ask).toHaveTextContent(
      "Remove Haircut? Customers can no longer book it, and it can't be brought back. Past bookings keep it.",
    );
    await vi.waitFor(() => expect(within(ask).getByText(/^Remove Haircut\?/)).toHaveFocus());
    await user.click(within(ask).getByRole("button", { name: "Keep Haircut" }));

    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(api.calls(REMOVE)).toHaveLength(0);
  });

  it("removes a service with no upcoming bookings and goes back to the list", async () => {
    const api = serviceApi({ [REMOVE]: [json(200, { ...detail, removedAt: NOW })] });
    const { url } = renderApp("/business/services/svc1");

    await removeFromPanel();

    expect(await findStatus()).toHaveTextContent("Haircut has been removed.");
    expect(url()).toBe("/business/services");
    expect(api.calls(REMOVE)[0]!.body).toBeUndefined();
  });

  it("R6: lists the bookings removal would cancel, with their staff, and removes on confirmation", async () => {
    const one = affected("bk1", "2026-12-01T14:00:00Z", "2026-12-01T15:00:00Z");
    const api = serviceApi({
      [REMOVE]: [
        apiError(409, "ConfirmationRequired", { affectedBookings: [one] }),
        json(200, { ...detail, removedAt: NOW }),
      ],
    });
    const { url } = renderApp("/business/services/svc1");
    const user = await removeFromPanel();

    const confirm = await screen.findByRole("region", {
      name: "Removing Haircut cancels these bookings, which have not started:",
    });
    expect(within(confirm).getByRole("listitem")).toHaveTextContent(
      "Tuesday 1 December 2026, 09:00-10:00 America/New_York (UTC-05:00) with Sam Staff",
    );
    expect(confirm).toHaveTextContent("Their customers and staff will be told.");
    await user.click(within(confirm).getByRole("button", { name: "Remove and cancel 1 booking" }));

    expect(await findStatus()).toHaveTextContent("Haircut has been removed.");
    expect(url()).toBe("/business/services");
    expect(api.calls(REMOVE)[1]!.body).toEqual({ confirm: { affectedBookingIds: ["bk1"] } });
  });

  it("R6: names a removed staff member as a staff member", async () => {
    serviceApi({
      [REMOVE]: [
        apiError(409, "ConfirmationRequired", {
          affectedBookings: [affected("bk1", "2026-12-01T14:00:00Z", "2026-12-01T15:00:00Z", "gone")],
        }),
      ],
    });
    renderApp("/business/services/svc1");
    await removeFromPanel();

    expect(await screen.findByRole("listitem")).toHaveTextContent("with a staff member");
  });

  it("R6: changes nothing when the owner keeps it at the confirmation", async () => {
    const api = serviceApi({
      [REMOVE]: [
        apiError(409, "ConfirmationRequired", {
          affectedBookings: [affected("bk1", "2026-12-01T14:00:00Z", "2026-12-01T15:00:00Z")],
        }),
      ],
    });
    renderApp("/business/services/svc1");
    const user = await removeFromPanel();

    await user.click(await screen.findByRole("button", { name: "Keep Haircut" }));

    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(api.calls(REMOVE)).toHaveLength(1);
  });

  it("R6: shows the new list, saying it changed, when the API answers with a different one", async () => {
    const a = affected("bk1", "2026-12-01T14:00:00Z", "2026-12-01T15:00:00Z");
    const b = affected("bk2", "2026-12-02T14:00:00Z", "2026-12-02T15:00:00Z", "s1");
    serviceApi({
      [REMOVE]: [
        apiError(409, "ConfirmationRequired", { affectedBookings: [a] }),
        apiError(409, "ConfirmationRequired", { affectedBookings: [a, b] }),
      ],
    });
    renderApp("/business/services/svc1");
    const user = await removeFromPanel();
    await user.click(await screen.findByRole("button", { name: "Remove and cancel 1 booking" }));

    expect(await screen.findByText("The list has changed since you last looked.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove and cancel 2 bookings" })).toBeInTheDocument();
  });

  it("shows the shared error when removing fails", async () => {
    serviceApi({ [REMOVE]: [apiError(500, "InternalError")] });
    renderApp("/business/services/svc1");

    await removeFromPanel();

    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong on our side. Please try again.");
  });

  it("says a removed service was removed, with no form or Remove", async () => {
    serviceApi({}, { removedAt: "2026-11-20T15:00:00Z" });
    renderApp("/business/services/svc1");

    expect(await screen.findByText("Haircut has been removed. Customers can no longer book it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove Haircut" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });

  it("isn't offered when adding a service", async () => {
    serviceApi();
    renderApp("/business/services/new");

    await screen.findByRole("heading", { level: 1, name: "Add a service" });
    expect(screen.queryByRole("button", { name: /^Remove/ })).not.toBeInTheDocument();
  });

  it("has no accessibility violations, with each panel open", async () => {
    serviceApi({
      [REMOVE]: [
        apiError(409, "ConfirmationRequired", {
          affectedBookings: [affected("bk1", "2026-12-01T14:00:00Z", "2026-12-01T15:00:00Z")],
        }),
      ],
    });
    const { container } = renderApp("/business/services/svc1");
    const user = await askToRemove();
    await expectNoAxeViolations(container);
    await user.click(within(screen.getByRole("region")).getByRole("button", { name: "Remove Haircut" }));
    await screen.findByRole("button", { name: "Remove and cancel 1 booking" });

    await expectNoAxeViolations(container);
  });
});
