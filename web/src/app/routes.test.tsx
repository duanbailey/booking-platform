import { render, screen } from "@testing-library/react";
import type { RouteObject } from "react-router";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";
import { expectNoAxeViolations } from "../test/axe";
import { rootRoute } from "./routes";

// T33: the root route catches what no screen handles: an unknown path, and an error a screen didn't catch.
function renderAt(path: string, children: RouteObject[] = []) {
  const router = createMemoryRouter([rootRoute(children)], { initialEntries: [path] });
  return render(<RouterProvider router={router} />);
}

describe("root route", () => {
  it("shows the not-found page for a path no route matches", async () => {
    renderAt("/no-such-page");

    expect(await screen.findByRole("heading", { level: 1, name: "Page not found" })).toBeInTheDocument();
    expect(screen.getByText("We couldn't find what you were looking for.")).toBeInTheDocument();
    expect(document.title).toBe("Page not found · Booking platform");
    // A way out for a visitor, who has no header (T44): `/` is login, or home for someone logged in.
    expect(screen.getByRole("link", { name: "Go to the home page" })).toHaveAttribute("href", "/");
  });

  it("shows the shared error message for an error a screen doesn't handle", async () => {
    const boom = {
      path: "/boom",
      loader: () => {
        throw new Error("boom");
      },
      element: <p>Never</p>,
    };

    renderAt("/boom", [boom]);

    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong on our side. Please try again.");
    expect(screen.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeInTheDocument();
    // The error page replaces the whole app, header included, so it needs its own way out (T44).
    expect(screen.getByRole("link", { name: "Go to the home page" })).toHaveAttribute("href", "/");
  });

  it("has no accessibility violations on the not-found page", async () => {
    const { container } = renderAt("/no-such-page");
    await screen.findByRole("heading", { level: 1 });

    await expectNoAxeViolations(container);
  });
});
