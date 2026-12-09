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
import { serviceName } from "@/widgets/booking-summary";
import {
  customerTime,
  insideNotice,
  loadManagedBooking,
  NoticeOption,
  overrideNote,
  serviceRemoved,
  type ManagedBooking,
} from "@/widgets/managed-booking";
import {
  loadSlotRange,
  refusalMessage,
  refusals,
  SlotList,
  SlotRange,
  type SlotRangeData,
} from "@/widgets/slot-picker";

// T41: a staff member or the owner moves a booking (rescheduleBooking, R5): staff to their own slots, the owner to any
// staff member who performs the service; "Include times inside the minimum notice" shows those slots
// (ignoreMinimumNotice) and moves with the override (R3). A refused move keeps the original slot (R5, R7). Offered
// until the booking starts. Wording in specs/09-ui.md "Reschedule".

interface RescheduleData extends ManagedBooking {
  /** The slots, or null when the booking can no longer be moved (cancelled, started, or its service removed). */
  range: SlotRangeData | null;
  notice: boolean;
  removed: boolean;
}

async function rescheduleLoader({ params, request }: LoaderFunctionArgs): Promise<RescheduleData> {
  const data = await loadManagedBooking(params.bookingId ?? "", request.signal);
  const { booking, business, owner } = data;
  const url = new URL(request.url);
  const notice = url.searchParams.get("notice") === "1";
  const removed = serviceRemoved(booking, data.names);
  const movable = booking.status === "Confirmed" && Date.parse(booking.startUtc) > Date.now() && !removed;
  const range = movable
    ? await loadSlotRange(booking.serviceId, business, url, request.signal, owner ? undefined : booking.staffId, notice)
    : null;
  return { ...data, range, notice, removed };
}

interface MoveRequest {
  key: string;
  startUtc: string;
  staffId: string;
  override: boolean;
}

type MoveAnswer = { key: string } & ({ moved: true } | { error: ApiError });

async function moveAction({ params, request }: ActionFunctionArgs): Promise<MoveAnswer> {
  const sent = (await request.json()) as MoveRequest;
  try {
    await session.authFetch(`/v1/bookings/${encodeURIComponent(params.bookingId ?? "")}/reschedule`, {
      method: "POST",
      body: {
        startUtc: sent.startUtc,
        staffId: sent.staffId,
        ...(sent.override ? { overrideMinimumNotice: true } : {}),
      },
      signal: request.signal,
    });
    return { key: sent.key, moved: true };
  } catch (error) {
    if (error instanceof ApiError) return { key: sent.key, error };
    throw error;
  }
}

function ReschedulePage() {
  const { booking, business, names, owner, range, notice, removed } = useLoaderData<RescheduleData>();
  const myZone = useSession().user?.timeZone ?? business.timeZone;
  const fetcher = useFetcher<MoveAnswer>();
  const navigate = useNavigate();
  const [review, setReview] = useState<{ slot: Slot; key: string; inside: boolean } | null>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (review) reviewHeading.current?.focus();
  }, [review]);

  const answer = review && fetcher.data?.key === review.key && fetcher.state === "idle" ? fetcher.data : null;
  const moved = answer && "moved" in answer;
  useEffect(() => {
    if (moved) void navigate(`/manage/bookings/${booking.id}`, { state: { message: "The booking has been moved." } });
  }, [moved, navigate, booking.id]);
  const error = answer && "error" in answer ? answer.error : null;
  const refused = error && refusals.includes(error.code) ? error : null;
  const zone = business.timeZone;
  const oldWhen = formatRange(booking.startUtc, booking.endUtc, zone);
  const staffNames = owner
    ? names.staff
    : Object.fromEntries(Object.entries(names.staff).filter(([id]) => id === booking.staffId));
  const nameOf = (id: string) => names.staff[id] ?? "a staff member";

  function move(slot: Slot, key: string) {
    void fetcher.submit({ key, startUtc: slot.startUtc, staffId: slot.staffId, override: notice } as never, {
      method: "post",
      encType: "application/json",
    });
  }

  return (
    <Page title={`Reschedule ${serviceName(booking, names)}`}>
      <p>
        <Link to={`/manage/bookings/${booking.id}`}>Back to the booking</Link>
      </p>
      <p>
        {serviceName(booking, names)} for {booking.customer.name}, {oldWhen}
      </p>
      {error?.code === "BookingCancelled" && (
        <Alert>
          <p>This booking has already been cancelled.</p>
        </Alert>
      )}
      {refused && review && (
        <Alert>
          <p>{refusalMessage(refused, review.slot, business, nameOf(review.slot.staffId))}</p>
          <p>The booking is still at {oldWhen}.</p>
        </Alert>
      )}
      {range === null ? (
        <p>
          {removed
            ? `${serviceName(booking, names)} has been removed, so this booking can't be moved.`
            : "This booking can no longer be moved."}
        </p>
      ) : review && !refused && error?.code !== "BookingCancelled" ? (
        <section className={panel.panel} aria-labelledby="move-heading">
          <h2 id="move-heading" tabIndex={-1} ref={reviewHeading}>
            Move the booking?
          </h2>
          <p>
            Move the booking from {oldWhen} to {formatRange(review.slot.startUtc, review.slot.endUtc, zone)}
            {review.slot.staffId !== booking.staffId && ` with ${nameOf(review.slot.staffId)}`}?
          </p>
          {customerTime(booking, review.slot.startUtc, review.slot.endUtc) && (
            <p>{customerTime(booking, review.slot.startUtc, review.slot.endUtc)}</p>
          )}
          {review.inside && <p>{overrideNote(business.minNoticeMinutes)}</p>}
          {error && <ErrorMessage error={error} />}
          <div className={panel.actions}>
            <button
              type="button"
              className={panel.primary}
              disabled={fetcher.state !== "idle"}
              onClick={() => move(review.slot, review.key)}
            >
              {fetcher.state !== "idle" ? "Moving…" : "Move booking"}
            </button>
            <button type="button" className={panel.secondary} onClick={() => setReview(null)}>
              Choose another time
            </button>
          </div>
        </section>
      ) : (
        error?.code !== "BookingCancelled" && (
          <SlotRange
            business={business}
            range={range}
            query={notice ? { notice: "1" } : {}}
            fields={<NoticeOption minNoticeMinutes={business.minNoticeMinutes} checked={notice} />}
          >
            <SlotList
              slots={range.slots}
              business={business}
              myZone={myZone}
              staffNames={staffNames}
              staffFilter={owner}
              onPick={(slot) =>
                setReview({
                  slot,
                  key: crypto.randomUUID(),
                  inside: notice && insideNotice(slot.startUtc, business.minNoticeMinutes, Date.now()),
                })
              }
            />
          </SlotRange>
        )
      )}
    </Page>
  );
}

export const manageRescheduleRoute: RouteObject = {
  path: "/manage/bookings/:bookingId/reschedule",
  loader: rescheduleLoader,
  action: moveAction,
  element: <ReschedulePage />,
};
