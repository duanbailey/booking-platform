import { useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs, RouteObject } from "react-router";
import { Link, useFetcher, useLoaderData, useLocation } from "react-router";
import { session, useSession } from "@/entities/session";
import { ApiError } from "@/shared/api/client";
import { formatRange } from "@/shared/lib/time";
import { Alert, ErrorMessage } from "@/shared/ui/ErrorMessage";
import { Page } from "@/shared/ui/Page";
import panel from "@/shared/ui/Panel.module.css";
import { Status } from "@/shared/ui/Status";
import {
  BookingSummary,
  insideCancellationWindow,
  loadBookingWithNames,
  serviceName,
  staffName,
  WindowClosedMessage,
  type BookingWithNames,
} from "@/widgets/booking-summary";

// T37: a booking's detail and cancel. Story "Customer cancels or reschedules, subject to the cancellation window":
// asks first; inside the window (R4) the actions are not offered and the page says why (specs/09-ui.md).

type DetailData = BookingWithNames;

async function detailLoader({ params, request }: LoaderFunctionArgs): Promise<DetailData> {
  return loadBookingWithNames(params.bookingId ?? "", request.signal);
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
  const { booking, business, names } = useLoaderData<DetailData>();
  const myZone = useSession().user?.timeZone ?? business.timeZone;
  const moved = (useLocation().state as { moved?: boolean } | null)?.moved === true;
  const fetcher = useFetcher<CancelAnswer>();
  const [confirming, setConfirming] = useState(false);
  const answer = fetcher.state === "idle" ? fetcher.data : undefined;
  const error = !confirming && answer && "error" in answer ? answer.error : null;
  const cancelled = answer && "cancelled" in answer;
  const changeable = booking.status === "Confirmed" && !insideCancellationWindow(booking, business);

  return (
    <Page title={serviceName(booking, names)}>
      {cancelled && <Status>Your booking has been cancelled.</Status>}
      {moved && !cancelled && <Status>Your booking has been moved.</Status>}
      {error?.code === "CancellationWindowPassed" && (
        <Alert>
          <WindowClosedMessage booking={booking} business={business} />
        </Alert>
      )}
      {error?.code === "BookingCancelled" && (
        <Alert>
          <p>This booking has already been cancelled.</p>
        </Alert>
      )}
      {error && !["CancellationWindowPassed", "BookingCancelled"].includes(error.code) && (
        <ErrorMessage error={error} />
      )}
      <BookingSummary booking={booking} names={names} myZone={myZone} />
      {booking.status === "Confirmed" && !changeable && !error && (
        <WindowClosedMessage booking={booking} business={business} />
      )}
      {changeable && !confirming && (
        <div className={panel.actions}>
          <button
            type="button"
            className={panel.secondary}
            disabled={fetcher.state !== "idle"}
            onClick={() => setConfirming(true)}
          >
            {fetcher.state !== "idle" ? "Cancelling…" : "Cancel"}
          </button>
          <Link to={`/bookings/${booking.id}/reschedule`} className={panel.secondary}>
            Reschedule
          </Link>
        </div>
      )}
      {changeable && confirming && (
        <section className={panel.panel} aria-labelledby="cancel-heading">
          <h2 id="cancel-heading">Cancel this booking?</h2>
          <p>
            {serviceName(booking, names)} with {staffName(booking, names)},{" "}
            {formatRange(booking.startUtc, booking.endUtc, booking.businessTimeZone)}. This can't be undone.
          </p>
          <div className={panel.actions}>
            <button
              type="button"
              className={panel.primary}
              onClick={() => {
                setConfirming(false);
                void fetcher.submit({}, { method: "post" });
              }}
            >
              Cancel booking
            </button>
            <button type="button" className={panel.secondary} onClick={() => setConfirming(false)}>
              Keep booking
            </button>
          </div>
        </section>
      )}
      <p>
        <Link to="/bookings">All my bookings</Link>
      </p>
    </Page>
  );
}

export const bookingDetailRoute: RouteObject = {
  path: "/bookings/:bookingId",
  loader: detailLoader,
  action: cancelAction,
  element: <DetailPage />,
};
