import { useState } from "react";
import type { LoaderFunctionArgs, RouteObject } from "react-router";
import { Link, useLoaderData } from "react-router";
import { session, useSession } from "@/entities/session";
import type { Booking, Page as ListPage } from "@/shared/api/pages";
import { formatDate, localDateOf } from "@/shared/lib/time";
import { ErrorMessage } from "@/shared/ui/ErrorMessage";
import { Page } from "@/shared/ui/Page";
import { BookingSummary, loadBookingNames, serviceName, type BookingNames } from "@/widgets/booking-summary";
import styles from "./MyBookings.module.css";

// T37: the customer's bookings (listMyBookings): upcoming (start from now) by default, past on request, each with
// "Show more" (specs/09-ui.md "My bookings").

type View = "upcoming" | "past";

interface MyBookingsData {
  view: View;
  /** The query for this view, without the cursor. */
  query: string;
  bookings: Booking[];
  nextCursor: string | null;
  names: BookingNames;
}

async function myBookingsLoader({ request }: LoaderFunctionArgs): Promise<MyBookingsData> {
  const view: View = new URL(request.url).searchParams.get("view") === "past" ? "past" : "upcoming";
  const now = encodeURIComponent(new Date().toISOString());
  const query = `/v1/me/bookings?${view === "past" ? "to" : "from"}=${now}&limit=50` as const;
  const first = await session.authFetch<ListPage<Booking>>(query, { signal: request.signal });
  const names = await loadBookingNames(first.items, request.signal);
  return { view, query, bookings: first.items, nextCursor: first.nextCursor, names };
}

function MyBookingsPage() {
  const data = useLoaderData<MyBookingsData>();
  return (
    <Page title="My bookings">
      <p>
        {data.view === "past" ? (
          <Link to="/bookings">Upcoming bookings</Link>
        ) : (
          <Link to="/bookings?view=past">Past bookings</Link>
        )}
      </p>
      <BookingList key={`${data.view}-${data.query}`} data={data} />
    </Page>
  );
}

/** The list, with "Show more" reading the next page (kept per view). */
function BookingList({ data }: { data: MyBookingsData }) {
  const myZone = useSession().user?.timeZone ?? "Etc/UTC";
  const [more, setMore] = useState<{ bookings: Booking[]; nextCursor: string | null; names: BookingNames } | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const bookings = [...data.bookings, ...(more?.bookings ?? [])];
  const names = more?.names ?? data.names;
  const nextCursor = more ? more.nextCursor : data.nextCursor;

  async function showMore() {
    if (nextCursor === null) return;
    setLoading(true);
    setError(null);
    try {
      const next = await session.authFetch<ListPage<Booking>>(
        `${data.query}&cursor=${encodeURIComponent(nextCursor)}` as `/v1/${string}`,
      );
      const merged = await loadBookingNames(next.items, undefined, names);
      setMore({ bookings: [...(more?.bookings ?? []), ...next.items], nextCursor: next.nextCursor, names: merged });
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }

  if (bookings.length === 0) {
    return <p>{data.view === "past" ? "You have no past bookings." : "You have no upcoming bookings."}</p>;
  }
  return (
    <>
      <ul className={styles.list}>
        {bookings.map((booking) => (
          <li key={booking.id}>
            <BookingSummary booking={booking} names={names} myZone={myZone} />
            <Link
              to={`/bookings/${booking.id}`}
              aria-label={`View ${serviceName(booking, names)}, ${formatDate(localDateOf(booking.startUtc, booking.businessTimeZone))}`}
            >
              View
            </Link>
          </li>
        ))}
      </ul>
      {error !== null && <ErrorMessage error={error} />}
      {nextCursor !== null && (
        <button type="button" className={styles.more} onClick={showMore} disabled={loading}>
          {loading ? "Loading…" : "Show more"}
        </button>
      )}
    </>
  );
}

export const myBookingsRoute: RouteObject = {
  path: "/bookings",
  loader: myBookingsLoader,
  element: <MyBookingsPage />,
};
