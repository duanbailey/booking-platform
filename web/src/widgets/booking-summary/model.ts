import { session } from "@/entities/session";
import {
  allPages,
  pageQuery,
  type Booking,
  type Business,
  type Page,
  type Service,
  type Staff,
} from "@/shared/api/pages";

// Names for showing bookings (T37): a booking carries only ids, so the business, service and staff names are read
// once per business or service (getBusiness, getService, listStaff).

export interface BookingNames {
  businesses: Record<string, Business>;
  services: Record<string, Service>;
  /** Staff names by staffId; a removed staff member is missing (listStaff leaves them out). */
  staff: Record<string, string>;
}

export const noNames: BookingNames = { businesses: {}, services: {}, staff: {} };

const unique = (ids: string[]) => [...new Set(ids)];

/** The names `bookings` need, skipping those `known` already has, merged with `known`. */
export async function loadBookingNames(
  bookings: Booking[],
  signal?: AbortSignal,
  known: BookingNames = noNames,
): Promise<BookingNames> {
  const businessIds = unique(bookings.map((b) => b.businessId)).filter((id) => !known.businesses[id]);
  const serviceIds = unique(bookings.map((b) => b.serviceId)).filter((id) => !known.services[id]);
  const [businesses, services, staffLists] = await Promise.all([
    Promise.all(
      businessIds.map((id) => session.authFetch<Business>(`/v1/businesses/${encodeURIComponent(id)}`, { signal })),
    ),
    Promise.all(
      serviceIds.map((id) => session.authFetch<Service>(`/v1/services/${encodeURIComponent(id)}`, { signal })),
    ),
    Promise.all(
      businessIds.map((id) =>
        allPages((cursor) =>
          session.authFetch<Page<Staff>>(`/v1/businesses/${encodeURIComponent(id)}/staff${pageQuery(cursor)}`, {
            signal,
          }),
        ),
      ),
    ),
  ]);
  return {
    businesses: { ...known.businesses, ...Object.fromEntries(businesses.map((b) => [b.id, b])) },
    services: { ...known.services, ...Object.fromEntries(services.map((s) => [s.id, s])) },
    staff: { ...known.staff, ...Object.fromEntries(staffLists.flat().map((s) => [s.staffId, s.name])) },
  };
}

export interface BookingWithNames {
  booking: Booking;
  business: Business;
  names: BookingNames;
}

/** One booking (getBooking) with its names, for the detail and reschedule pages. */
export async function loadBookingWithNames(bookingId: string, signal: AbortSignal): Promise<BookingWithNames> {
  const booking = await session.authFetch<Booking>(`/v1/bookings/${encodeURIComponent(bookingId)}`, { signal });
  const names = await loadBookingNames([booking], signal);
  return { booking, business: names.businesses[booking.businessId]!, names };
}

/**
 * Whether a customer may no longer cancel or reschedule (R4): the booking starts less than the business's window from
 * now. Exactly N hours before is still allowed. The app only hides the actions; the API decides (specs/09-ui.md).
 */
export function insideCancellationWindow(booking: Booking, business: Business, now: number = Date.now()): boolean {
  return now > Date.parse(booking.startUtc) - business.cancellationWindowHours * 3_600_000;
}
