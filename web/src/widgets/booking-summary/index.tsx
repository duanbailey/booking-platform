import { Link } from "react-router";
import type { Booking, Business } from "@/shared/api/pages";
import { formatDuration, formatMinutes, formatRange } from "@/shared/lib/time";
import type { BookingNames } from "./model";

export {
  insideCancellationWindow,
  loadBookingNames,
  loadBookingWithNames,
  noNames,
  type BookingNames,
  type BookingWithNames,
} from "./model";

// How a customer's booking is shown (T37, specs/09-ui.md "My bookings"): service, staff and business, the time in
// the business's zone with "Your time" when the customer's differs (R2), the elapsed duration, and who cancelled it.

/** "Haircut", or a fallback while names are missing. */
export function serviceName(booking: Booking, names: BookingNames): string {
  return names.services[booking.serviceId]?.name ?? "Booking";
}

export function staffName(booking: Booking, names: BookingNames): string {
  return names.staff[booking.staffId] ?? "a staff member";
}

interface SummaryProps {
  booking: Booking;
  names: BookingNames;
  /** The customer's own zone (R2). */
  myZone: string;
}

/** The booking's lines: who and where, when (both zones), how long, and who cancelled it. */
export function BookingSummary({ booking, names, myZone }: SummaryProps) {
  const business = names.businesses[booking.businessId];
  const zone = booking.businessTimeZone;
  return (
    <>
      <p>
        {serviceName(booking, names)} with {staffName(booking, names)} at{" "}
        <Link to={`/b/${booking.businessId}`}>{business?.name ?? "the business"}</Link>
      </p>
      <p>When: {formatRange(booking.startUtc, booking.endUtc, zone)}</p>
      {myZone !== zone && <p>Your time: {formatRange(booking.startUtc, booking.endUtc, myZone)}</p>}
      <p>Duration: {formatDuration(booking.startUtc, booking.endUtc)}</p>
      {booking.status === "Cancelled" && (
        <p>
          {booking.cancellationReason === "CustomerCancelled"
            ? "Cancelled by you"
            : `Cancelled by ${business?.name ?? "the business"}`}
        </p>
      )}
    </>
  );
}

/** R4: why a booking can no longer be changed online, pointing to a new booking (specs/09-ui.md). */
export function WindowClosedMessage({ booking, business }: { booking: Booking; business: Business }) {
  return (
    <p>
      This booking starts within {formatMinutes(business.cancellationWindowHours * 60)}, so it can no longer be
      cancelled or rescheduled online. To cancel it, contact {business.name}. To change the time,{" "}
      <Link to={`/b/${business.id}/services/${booking.serviceId}`}>book a new one</Link>.
    </p>
  );
}
