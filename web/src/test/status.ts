import { screen, waitFor } from "@testing-library/react";

/**
 * The page's status message once it has its text. Status regions render empty and are filled a moment later (T44,
 * shared/ui/Status), so finding the region alone isn't enough.
 */
export function findStatus(): Promise<HTMLElement> {
  return waitFor(() => {
    const region = screen.getByRole("status");
    if (!region.textContent) throw new Error("The status region is still empty.");
    return region;
  });
}
