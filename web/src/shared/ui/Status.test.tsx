import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Status, STATUS_DELAY_MS } from "./Status";

// T44 (decided 2026-11-30): some screen readers announce only changes to a live region, not a region inserted with
// its text already in it, so a status message renders its region empty and fills it a moment later.

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Status", () => {
  it("renders an empty status region, then fills it", () => {
    render(<Status>Your settings have been saved.</Status>);

    const region = screen.getByRole("status");
    expect(region).toBeEmptyDOMElement();

    act(() => vi.advanceTimersByTime(STATUS_DELAY_MS));

    expect(region).toHaveTextContent("Your settings have been saved.");
    expect(screen.getByRole("status")).toBe(region); // the same region, so the change is what is announced
  });

  it("shows a changed message in the same region at once", () => {
    const { rerender } = render(<Status>First.</Status>);
    act(() => vi.advanceTimersByTime(STATUS_DELAY_MS));
    const region = screen.getByRole("status");

    rerender(<Status>Second.</Status>);

    expect(region).toHaveTextContent("Second.");
  });

  it("doesn't fill a region that has gone", () => {
    const { unmount } = render(<Status>Gone.</Status>);
    unmount();

    expect(() => act(() => vi.advanceTimersByTime(STATUS_DELAY_MS))).not.toThrow();
  });
});
