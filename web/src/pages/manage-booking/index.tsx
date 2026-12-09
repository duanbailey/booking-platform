import { useEffect, useRef, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs, RouteObject } from "react-router";
import { Link, useFetcher, useLoaderData, useLocation } from "react-router";
import { session } from "@/entities/session";
import { ApiError } from "@/shared/api/client";
import type { Page as ListPage } from "@/shared/api/pages";
import type { components } from "@/shared/api/schema";
import { formatDuration, formatInstant, formatRange } from "@/shared/lib/time";
import { Alert, ErrorMessage } from "@/shared/ui/ErrorMessage";
import { Page } from "@/shared/ui/Page";
import panel from "@/shared/ui/Panel.module.css";
import { serviceName, staffName } from "@/widgets/booking-summary";
import {
  bookingTitle,
  cancelledBy,
  customerTime,
  loadManagedBooking,
  serviceRemoved,
  type ManagedBooking,
} from "@/widgets/managed-booking";
import { Status } from "@/shared/ui/Status";

// T41: a booking as its staff member or the owner sees it: detail, history (getBookingHistory: who made it, moves,
// R3 overrides; ADR 0003) and cancel (cancelBooking), which no cancellation window limits for them (R4) and which is
// offered until the booking ends; Reschedule until it starts. Wording in specs/09-ui.md "Booking detail".

type HistoryEntry = components["schemas"]["BookingHistoryEntry"];

interface DetailData extends ManagedBooking {
  history: ListPage<HistoryEntry>;
  historyPath: `/v1/${string}`;
  /** When the data was loaded: whether the booking has started or ended (reloaded after a cancel). */
  now: number;
}

async function detailLoader({ params, request }: LoaderFunctionArgs): Promise<DetailData> {
  const data = await loadManagedBooking(params.bookingId ?? "", request.signal);
  const historyPath = `/v1/bookings/${encodeURIComponent(data.booking.id)}/history?limit=50` as const;
  const history = await session.authFetch<ListPage<HistoryEntry>>(historyPath, { signal: request.signal });
  return { ...data, history, historyPath, now: Date.now() };
}

type CancelAnswer = { cancelled: true } | { error: ApiError };

async function cancelAction({ params, request }: ActionFunctionArgs): Promise<CancelAnswer> {
  try {
    await session.authFetch(`/v1/bookings/${encodeURIComponent(params.bookingId ?? "")}/cancel`, {
      method: "POST",
      signal: request.signal,
    });
    return { cancelled: true };
  } catch (error) {
    if (error instanceof ApiError) return { error };
    throw error;
  }
}

function DetailPage() {
  const data = useLoaderData<DetailData>();
  const { booking, business, names, owner, now } = data;
  const message = (useLocation().state as { message?: string } | null)?.message;
  const fetcher = useFetcher<CancelAnswer>();
  const [asking, setAsking] = useState(false);
  const askHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (asking) askHeading.current?.focus();
  }, [asking]);

  const answer = fetcher.state === "idle" ? fetcher.data : undefined;
  const error = answer && "error" in answer ? answer.error : null;
  const cancelled = answer && "cancelled" in answer;
  const live = booking.status === "Confirmed";
  const cancellable = live && Date.parse(booking.endUtc) > now;
  const movable = live && Date.parse(booking.startUtc) > now && !serviceRemoved(booking, names);
  const when = formatRange(booking.startUtc, booking.endUtc, booking.businessTimeZone);
  const cancelledText = cancelledBy(booking, business.name);

  return (
    <Page title={serviceName(booking, names)}>
      <p>
        <Link to={`/manage/${business.id}/bookings`}>{owner ? "All bookings" : "Your bookings"}</Link>
      </p>
      {cancelled && <Status>The booking has been cancelled.</Status>}
      {message && !cancelled && <Status>{message}</Status>}
      {error?.code === "BookingCancelled" && (
        <Alert>
          <p>This booking has already been cancelled.</p>
        </Alert>
      )}
      {error && error.code !== "BookingCancelled" && <ErrorMessage error={error} />}
      <p>
        {serviceName(booking, names)} with {staffName(booking, names)}
      </p>
      <p>
        Customer: {booking.customer.name} ({booking.customer.email})
      </p>
      <p>When: {when}</p>
      {customerTime(booking) && <p>{customerTime(booking)}</p>}
      <p>Duration: {formatDuration(booking.startUtc, booking.endUtc)}</p>
      {cancelledText && <p>{cancelledText}</p>}
      {cancellable && !asking && (
        <div className={panel.actions}>
          <button
            type="button"
            className={panel.secondary}
            disabled={fetcher.state !== "idle"}
            onClick={() => setAsking(true)}
          >
            {fetcher.state !== "idle" ? "Cancelling…" : "Cancel"}
          </button>
          {movable && (
            <Link to={`/manage/bookings/${booking.id}/reschedule`} className={panel.secondary}>
              Reschedule
            </Link>
          )}
        </div>
      )}
      {cancellable && asking && (
        <section className={panel.panel} aria-labelledby="cancel-heading">
          <h2 id="cancel-heading" tabIndex={-1} ref={askHeading}>
            Cancel this booking?
          </h2>
          <p>
            {bookingTitle(booking, names, true)}, {when}. The customer will be told.
          </p>
          <div className={panel.actions}>
            <button
              type="button"
              className={panel.primary}
              onClick={() => {
                setAsking(false);
                void fetcher.submit({}, { method: "post" });
              }}
            >
              Cancel booking
            </button>
            <button type="button" className={panel.secondary} onClick={() => setAsking(false)}>
              Keep booking
            </button>
          </div>
        </section>
      )}
      <History key={data.historyPath} data={data} />
    </Page>
  );
}

const roles: Record<HistoryEntry["actor"]["role"], string> = { Owner: "owner", Staff: "staff", Customer: "customer" };

function describe(entry: HistoryEntry, zone: string): string {
  const at = formatInstant(entry.at, zone);
  const who = `${entry.actor.name} (${roles[entry.actor.role]})`;
  const what =
    entry.type === "Rescheduled" && entry.previousSlot
      ? `Moved from ${formatRange(entry.previousSlot.startUtc, entry.previousSlot.endUtc, zone)} to ` +
        `${formatRange(entry.slot.startUtc, entry.slot.endUtc, zone)} by ${who}`
      : `Created by ${who}`;
  return `${at}: ${what}${entry.minimumNoticeOverridden ? ", minimum notice overridden" : ""}`;
}

/** The booking's history, oldest first, with Show more (getBookingHistory). */
function History({ data }: { data: DetailData }) {
  const { history, historyPath, booking } = data;
  const [more, setMore] = useState<ListPage<HistoryEntry> | null>(null);
  const [error, setError] = useState<unknown>(null);
  const items = [...history.items, ...(more?.items ?? [])];
  const next = more ? more.nextCursor : history.nextCursor;

  async function showMore() {
    if (next === null) return;
    setError(null);
    try {
      const page = await session.authFetch<ListPage<HistoryEntry>>(
        `${historyPath}&cursor=${encodeURIComponent(next)}` as `/v1/${string}`,
      );
      setMore({ items: [...(more?.items ?? []), ...page.items], nextCursor: page.nextCursor });
    } catch (e) {
      setError(e);
    }
  }

  return (
    <section aria-labelledby="history-heading">
      <h2 id="history-heading">History</h2>
      <ul aria-labelledby="history-heading">
        {items.map((entry, i) => (
          <li key={`${entry.at}-${i}`}>{describe(entry, booking.businessTimeZone)}</li>
        ))}
      </ul>
      {error !== null && <ErrorMessage error={error} />}
      {next !== null && (
        <button type="button" className={panel.secondary} onClick={showMore}>
          Show more
        </button>
      )}
    </section>
  );
}

export const manageBookingRoute: RouteObject = {
  path: "/manage/bookings/:bookingId",
  loader: detailLoader,
  action: cancelAction,
  element: <DetailPage />,
};
