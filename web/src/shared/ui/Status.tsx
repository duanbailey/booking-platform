import { useEffect, useState, type ReactNode } from "react";

/** How long the status region stays empty before its message is filled in. */
export const STATUS_DELAY_MS = 100;

/**
 * A status message (role="status", polite). T44 (decided 2026-11-30): some screen readers announce only changes to a
 * live region, not a region inserted with its text already in it (e.g. a success message on the page a screen goes
 * to, or one shown after saving), so the region is rendered empty and filled a moment later. A later change to the
 * message is shown at once, in the same region.
 */
export function Status({ children }: { children: ReactNode }) {
  const [filled, setFilled] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setFilled(true), STATUS_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  return <p role="status">{filled ? children : null}</p>;
}
