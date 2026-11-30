import { notFoundError, session } from "@/entities/session";
import type { Booking, Business } from "@/shared/api/pages";
import type { components } from "@/shared/api/schema";
import { loadBookingNames, type BookingNames } from "@/widgets/booking-summary";

// T41: one booking for its staff member or the business's owner (getBooking). The API also answers the booking's
// customer, but these are the staff screens: anyone who is neither gets the not-found page (specs/09-ui.md).

export interface ManagedBooking {
  booking: Booking;
  business: Business;
  names: BookingNames;
  /** The viewer owns the business (sees every booking, and moves to any staff member). */
  owner: boolean;
}

/** Whether the booking's service was removed (T39a): it has no slots, so the booking can't be moved. */
export function serviceRemoved(booking: Booking, names: BookingNames): boolean {
  // getService answers with the ServiceDetail, removedAt included.
  const service = names.services[booking.serviceId] as Partial<components["schemas"]["ServiceDetail"]> | undefined;
  return Boolean(service?.removedAt);
}

export async function loadManagedBooking(bookingId: string, signal: AbortSignal): Promise<ManagedBooking> {
  await session.start();
  const booking = await session.authFetch<Booking>(`/v1/bookings/${encodeURIComponent(bookingId)}`, { signal });
  const user = session.getState().user;
  const owner = user?.ownedBusinessId === booking.businessId;
  const ownStaff = user?.staff.some((s) => s.staffId === booking.staffId) ?? false;
  if (!owner && !ownStaff) throw notFoundError("Not this booking's staff member or owner.");
  const names = await loadBookingNames([booking], signal);
  return { booking, business: names.businesses[booking.businessId]!, names, owner };
}
