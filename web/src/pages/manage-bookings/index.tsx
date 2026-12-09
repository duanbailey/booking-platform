import { useState } from "react";
import type { LoaderFunctionArgs, RouteObject } from "react-router";
import { Form, Link, useLoaderData } from "react-router";
import { businessRole, session } from "@/entities/session";
import {
  allPages,
  pageQuery,
  type Booking,
  type Business,
  type Page as ListPage,
  type Staff,
} from "@/shared/api/pages";
import { formatDate, formatRange, localDateOf } from "@/shared/lib/time";
import { ErrorMessage } from "@/shared/ui/ErrorMessage";
import fieldStyles from "@/shared/ui/Field.module.css";
import { Page } from "@/shared/ui/Page";
import panel from "@/shared/ui/Panel.module.css";
import { loadBookingNames, serviceName, type BookingNames } from "@/widgets/booking-summary";
import { bookingTitle, cancelledBy, customerTime } from "@/widgets/managed-booking";
import styles from "./ManageBookings.module.css";

// T41: the business's bookings (listBusinessBookings): a staff member's own, or every booking for the owner, who can
// filter by staff member. Upcoming (start from now) by default, past on request, each with Show more, like the
// customer's My bookings (specs/09-ui.md "Bookings").

type View = "upcoming" | "past";

interface BookingsData {
  business: Business;
  owner: boolean;
  view: View;
  /** The owner's staff filter, or "" for everyone. */
  staff: string;
  /** Active staff for the filter, by listStaff's order. */
  staffList: Staff[];
  /** The list's address without a cursor, for Show more. */
  query: `/v1/${string}`;
  first: ListPage<Booking>;
  names: BookingNames;
}

async function bookingsLoader({ params, request }: LoaderFunctionArgs): Promise<BookingsData> {
  const businessId = params.businessId ?? "";
  const role = await businessRole(businessId);
  const url = new URL(request.url);
  const view: View = url.searchParams.get("view") === "past" ? "past" : "upcoming";
  const staff = role.owner ? (url.searchParams.get("staff") ?? "") : "";
  const signal = request.signal;
  const id = encodeURIComponent(businessId);
  const now = encodeURIComponent(new Date().toISOString());
  const filter = staff ? `staffId=${encodeURIComponent(staff)}&` : "";
  const query = `/v1/businesses/${id}/bookings?${filter}${view === "past" ? "to" : "from"}=${now}&limit=50` as const;
  const [business, staffList, first] = await Promise.all([
    session.authFetch<Business>(`/v1/businesses/${id}`, { signal }),
    allPages((cursor) =>
      session.authFetch<ListPage<Staff>>(`/v1/businesses/${id}/staff${pageQuery(cursor)}`, { signal }),
    ),
    session.authFetch<ListPage<Booking>>(query, { signal }),
  ]);
  const known: BookingNames = {
    businesses: { [business.id]: business },
    services: {},
    staff: Object.fromEntries(staffList.map((s) => [s.staffId, s.name])),
  };
  const names = await loadBookingNames(first.items, signal, known);
  return { business, owner: role.owner, view, staff, staffList, query, first, names };
}

function BookingsPage() {
  const data = useLoaderData<BookingsData>();
  const { business, owner, view, staff, staffList } = data;
  const base = `/manage/${business.id}/bookings`;
  const staffQuery = staff ? `staff=${encodeURIComponent(staff)}` : "";
  const join = (...parts: string[]) => {
    const q = parts.filter(Boolean).join("&");
    return q ? `${base}?${q}` : base;
  };
  return (
    <Page title={owner ? "All bookings" : "Your bookings"}>
      {owner && (
        <Form method="get" className={styles.filter} key={staff}>
          <div className={fieldStyles.field}>
            <label htmlFor="staff-filter">Staff</label>
            <select id="staff-filter" name="staff" defaultValue={staff}>
              <option value="">Everyone</option>
              {staffList.map((s) => (
                <option key={s.staffId} value={s.staffId}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          {view === "past" && <input type="hidden" name="view" value="past" />}
          <button type="submit" className={panel.secondary}>
            Show
          </button>
        </Form>
      )}
      <p>
        {view === "past" ? (
          <Link to={join(staffQuery)}>Upcoming bookings</Link>
        ) : (
          <Link to={join(staffQuery, "view=past")}>Past bookings</Link>
        )}
      </p>
      <BookingList key={data.query} data={data} />
    </Page>
  );
}

/** The list, with Show more reading the next page (kept per view and filter). */
function BookingList({ data }: { data: BookingsData }) {
  const { business, owner, view, query, first } = data;
  const [more, setMore] = useState<{ bookings: Booking[]; nextCursor: string | null; names: BookingNames } | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const bookings = [...first.items, ...(more?.bookings ?? [])];
  const names = more?.names ?? data.names;
  const nextCursor = more ? more.nextCursor : first.nextCursor;

  async function showMore() {
    if (nextCursor === null) return;
    setLoading(true);
    setError(null);
    try {
      const next = await session.authFetch<ListPage<Booking>>(
        `${query}&cursor=${encodeURIComponent(nextCursor)}` as `/v1/${string}`,
      );
      const merged = await loadBookingNames(next.items, undefined, names);
      setMore({ bookings: [...(more?.bookings ?? []), ...next.items], nextCursor: next.nextCursor, names: merged });
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }

  if (bookings.length === 0) return <p>{view === "past" ? "No past bookings." : "No upcoming bookings."}</p>;
  return (
    <>
      <ul aria-label="Bookings" className={styles.list}>
        {bookings.map((b) => {
          const cancelled = cancelledBy(b, business.name);
          const theirs = customerTime(b);
          return (
            <li key={b.id}>
              <p>{bookingTitle(b, names, owner)}</p>
              <p>{formatRange(b.startUtc, b.endUtc, b.businessTimeZone)}</p>
              {theirs && <p>{theirs}</p>}
              {cancelled && <p>{cancelled}</p>}
              <Link
                to={`/manage/bookings/${b.id}`}
                aria-label={`View ${serviceName(b, names)} for ${b.customer.name}, ${formatDate(localDateOf(b.startUtc, b.businessTimeZone))}`}
              >
                View
              </Link>
            </li>
          );
        })}
      </ul>
      {error !== null && <ErrorMessage error={error} />}
      {nextCursor !== null && (
        <button type="button" className={panel.secondary} onClick={showMore} disabled={loading}>
          {loading ? "Loading…" : "Show more"}
        </button>
      )}
    </>
  );
}

export const manageBookingsRoute: RouteObject = {
  path: "/manage/:businessId/bookings",
  loader: bookingsLoader,
  element: <BookingsPage />,
};
