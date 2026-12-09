import { useEffect, useRef, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs, RouteObject } from "react-router";
import { Link, useFetcher, useLoaderData, useNavigate } from "react-router";
import { session, useSession } from "@/entities/session";
import { ApiError } from "@/shared/api/client";
import type { Slot } from "@/shared/api/pages";
import { formatRange } from "@/shared/lib/time";
import { Alert, ErrorMessage } from "@/shared/ui/ErrorMessage";
import { Page } from "@/shared/ui/Page";
import panel from "@/shared/ui/Panel.module.css";
import {
  BookingSummary,
  insideCancellationWindow,
  loadBookingWithNames,
  serviceName,
  WindowClosedMessage,
  type BookingWithNames,
} from "@/widgets/booking-summary";
import {
  loadSlotRange,
  refusalMessage,
  refusals,
  SlotList,
  SlotRange,
  type SlotRangeData,
} from "@/widgets/slot-picker";

// T37: reschedule (rescheduleBooking) to a slot of the same staff member, after asking. A failed move keeps the
// original slot (R5); inside the cancellation window it isn't offered (R4). Wording in specs/09-ui.md.

interface RescheduleData extends BookingWithNames {
  /** The staff member's slots, or null when the booking can't be moved (cancelled, or inside the window). */
  range: SlotRangeData | null;
}

async function rescheduleLoader({ params, request }: LoaderFunctionArgs): Promise<RescheduleData> {
  const data = await loadBookingWithNames(params.bookingId ?? "", request.signal);
  const { booking, business } = data;
  const movable = booking.status === "Confirmed" && !insideCancellationWindow(booking, business);
  const range = movable
    ? await loadSlotRange(booking.serviceId, business, new URL(request.url), request.signal, booking.staffId)
    : null;
  return { ...data, range };
}

type MoveAnswer = { key: string } & ({ moved: true } | { error: ApiError });

async function moveAction({ params, request }: ActionFunctionArgs): Promise<MoveAnswer> {
  const form = await request.formData();
  const key = String(form.get("key") ?? "");
  try {
    await session.authFetch(`/v1/bookings/${encodeURIComponent(params.bookingId ?? "")}/reschedule`, {
      method: "POST",
      body: { startUtc: String(form.get("startUtc") ?? "") },
      signal: request.signal,
    });
    return { key, moved: true };
  } catch (error) {
    if (error instanceof ApiError) return { key, error };
    throw error;
  }
}

interface Review {
  slot: Slot;
  /** Matches the action's answer to this review. */
  key: string;
}

function ReschedulePage() {
  const { booking, business, names, range } = useLoaderData<RescheduleData>();
  const myZone = useSession().user?.timeZone ?? business.timeZone;
  const fetcher = useFetcher<MoveAnswer>();
  const navigate = useNavigate();
  const [review, setReview] = useState<Review | null>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (review) reviewHeading.current?.focus();
  }, [review]); // review changes only when a slot is picked

  const answer = review && fetcher.data?.key === review.key && fetcher.state === "idle" ? fetcher.data : null;
  const moved = answer && "moved" in answer;
  useEffect(() => {
    if (moved) void navigate(`/bookings/${booking.id}`, { state: { moved: true } });
  }, [moved, navigate, booking.id]);
  const error = answer && "error" in answer ? answer.error : null;
  const closing =
    error && [...refusals, "CancellationWindowPassed", "BookingCancelled"].includes(error.code) ? error : null;
  const zone = business.timeZone;
  const staffNames = Object.fromEntries(Object.entries(names.staff).filter(([id]) => id === booking.staffId));
  const oldWhen = formatRange(booking.startUtc, booking.endUtc, zone);

  return (
    <Page title={`Reschedule ${serviceName(booking, names)}`}>
      <BookingSummary booking={booking} names={names} myZone={myZone} />
      <p>
        <Link to={`/bookings/${booking.id}`}>Back to the booking</Link>
      </p>
      {closing?.code === "CancellationWindowPassed" && (
        <Alert>
          <WindowClosedMessage booking={booking} business={business} />
        </Alert>
      )}
      {closing?.code === "BookingCancelled" && (
        <Alert>
          <p>This booking has already been cancelled.</p>
        </Alert>
      )}
      {closing && review && refusals.includes(closing.code) && (
        <Alert>
          <p>{refusalMessage(closing, review.slot, business, names.staff[review.slot.staffId] ?? "a staff member")}</p>
          <p>Your booking is still at {oldWhen}.</p>
        </Alert>
      )}
      {range === null ? (
        booking.status === "Confirmed" && <WindowClosedMessage booking={booking} business={business} />
      ) : review && !closing ? (
        <section className={panel.panel} aria-labelledby="move-heading">
          <h2 id="move-heading" tabIndex={-1} ref={reviewHeading}>
            Move your booking?
          </h2>
          <p>
            Move your booking from {oldWhen} to {formatRange(review.slot.startUtc, review.slot.endUtc, zone)}?
          </p>
          {error && <ErrorMessage error={error} />}
          <div className={panel.actions}>
            <button
              type="button"
              className={panel.primary}
              disabled={fetcher.state !== "idle"}
              onClick={() =>
                void fetcher.submit({ startUtc: review.slot.startUtc, key: review.key }, { method: "post" })
              }
            >
              {fetcher.state !== "idle" ? "Moving…" : "Move booking"}
            </button>
            <button type="button" className={panel.secondary} onClick={() => setReview(null)}>
              Choose another time
            </button>
          </div>
        </section>
      ) : (
        closing?.code !== "CancellationWindowPassed" &&
        closing?.code !== "BookingCancelled" && (
          <SlotRange business={business} range={range}>
            <SlotList
              slots={range.slots}
              business={business}
              myZone={myZone}
              staffNames={staffNames}
              staffFilter={false}
              onPick={(slot) => setReview({ slot, key: crypto.randomUUID() })}
            />
          </SlotRange>
        )
      )}
    </Page>
  );
}

export const rescheduleRoute: RouteObject = {
  path: "/bookings/:bookingId/reschedule",
  loader: rescheduleLoader,
  action: moveAction,
  element: <ReschedulePage />,
};
