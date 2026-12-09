import type { Booking } from "@/shared/api/pages";
import { formatMinutes, formatRange } from "@/shared/lib/time";
import { serviceName, staffName, type BookingNames } from "@/widgets/booking-summary";
import styles from "./ManagedBooking.module.css";

export { loadManagedBooking, serviceRemoved, type ManagedBooking } from "./model";

// T41: a booking as its staff member or the owner sees it (specs/09-ui.md "Bookings", "Booking detail"): the service,
// the staff member (for the owner, who sees everyone's), the customer, and who cancelled it.

/** E.g. "Haircut for Cara Customer", or with the staff member: "Haircut with Sam Ortiz for Cara Customer". */
export function bookingTitle(booking: Booking, names: BookingNames, withStaff: boolean): string {
  const staff = withStaff ? ` with ${staffName(booking, names)}` : "";
  return `${serviceName(booking, names)}${staff} for ${booking.customer.name}`;
}

/** Why the business cancelled, for staff screens (the customer's screens don't say). */
const businessReasons: Partial<Record<NonNullable<Booking["cancellationReason"]>, string>> = {
  TimeOff: "time off",
  AvailabilityChanged: "availability changed",
  StaffRemoved: "staff removed",
  ServiceRemoved: "service removed",
};

/**
 * "Cancelled by the customer", or "Cancelled by <business>" with why when it followed a change (e.g. "(time off)"),
 * or null for a live booking.
 */
export function cancelledBy(booking: Booking, businessName: string): string | null {
  if (booking.status !== "Cancelled") return null;
  if (booking.cancellationReason === "CustomerCancelled") return "Cancelled by the customer";
  const why = booking.cancellationReason ? businessReasons[booking.cancellationReason] : undefined;
  return `Cancelled by ${businessName}${why ? ` (${why})` : ""}`;
}

/** R2: "Customer's time: …" for a range in the customer's own zone, or null when it is the business's. */
export function customerTime(booking: Booking, startUtc = booking.startUtc, endUtc = booking.endUtc): string | null {
  const zone = booking.customer.timeZone;
  return zone === booking.businessTimeZone ? null : `Customer's time: ${formatRange(startUtc, endUtc, zone)}`;
}

/** Whether a slot starts inside the minimum notice (R3), so choosing it uses the override. */
export function insideNotice(startUtc: string, minNoticeMinutes: number, now: number): boolean {
  return Date.parse(startUtc) < now + minNoticeMinutes * 60_000;
}

/** Said in a review when the chosen slot uses the R3 override. */
export function overrideNote(minNoticeMinutes: number): string {
  return `This is inside the minimum notice (${formatMinutes(minNoticeMinutes)}); the override will be recorded.`;
}

/** The R3 override option's label, e.g. "Include times inside the minimum notice (2 hours)". */
export function noticeLabel(minNoticeMinutes: number): string {
  return `Include times inside the minimum notice (${formatMinutes(minNoticeMinutes)})`;
}

/** The R3 override checkbox, for a slot picker's form (name "notice", value "1"). */
export function NoticeOption({ minNoticeMinutes, checked }: { minNoticeMinutes: number; checked: boolean }) {
  return (
    <label className={styles.option}>
      <input type="checkbox" name="notice" value="1" defaultChecked={checked} />
      {noticeLabel(minNoticeMinutes)}
    </label>
  );
}
