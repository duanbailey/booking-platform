import { useEffect, useId, useRef } from "react";
import type { ApiError } from "@/shared/api/client";
import type { AffectedBooking } from "@/shared/api/pages";
import panel from "@/shared/ui/Panel.module.css";

// The R6 confirm step (T38; reused by staff removal, time off and availability, T39-T42): list the bookings a change
// would cancel and resend with confirm.affectedBookingIds only if the user confirms. When the API answers with a
// different list, show it again and say so (specs/09-ui.md "R6 confirm before cancelling").

/** The bookings a 409 ConfirmationRequired lists, or none. */
export function affectedBookings(error: ApiError | null | undefined): AffectedBooking[] {
  if (error?.code !== "ConfirmationRequired") return [];
  const list = error.details.affectedBookings;
  return Array.isArray(list) ? (list as AffectedBooking[]) : [];
}

/** Whether a resend confirmed `sent` but the API answered with a different list. */
export function listChanged(sent: string[], answered: AffectedBooking[]): boolean {
  if (sent.length === 0) return false;
  const now = answered.map((b) => b.bookingId).sort();
  return sent.length !== now.length || [...sent].sort().some((id, i) => id !== now[i]);
}

interface ConfirmAffectedProps {
  /** The screen's sentence introducing the list, e.g. "Changing the time zone to … cancels these bookings, …:". */
  intro: string;
  bookings: AffectedBooking[];
  /** One booking as a line. */
  describe: (booking: AffectedBooking) => string;
  /** A sentence after the list, e.g. who will be told. */
  note?: string;
  confirmLabel: string;
  cancelLabel: string;
  /** The API answered a confirmation with a different list. */
  changed: boolean;
  busy: boolean;
  onConfirm: (bookingIds: string[]) => void;
  onCancel: () => void;
}

export function ConfirmAffected(props: ConfirmAffectedProps) {
  const { intro, bookings, describe, note, confirmLabel, cancelLabel, changed, busy, onConfirm, onCancel } = props;
  const introId = useId();
  const introRef = useRef<HTMLParagraphElement>(null);
  const ids = bookings.map((b) => b.bookingId);
  const listKey = ids.join(",");
  useEffect(() => {
    introRef.current?.focus();
  }, [listKey]);

  return (
    <section className={panel.warning} aria-labelledby={introId}>
      {changed && <p>The list has changed since you last looked.</p>}
      <p id={introId} tabIndex={-1} ref={introRef}>
        {intro}
      </p>
      <ul>
        {bookings.map((b) => (
          <li key={b.bookingId}>{describe(b)}</li>
        ))}
      </ul>
      {note && <p>{note}</p>}
      <div className={panel.actions}>
        <button type="button" className={panel.primary} disabled={busy} onClick={() => onConfirm(ids)}>
          {confirmLabel}
        </button>
        <button type="button" className={panel.secondary} onClick={onCancel}>
          {cancelLabel}
        </button>
      </div>
    </section>
  );
}
