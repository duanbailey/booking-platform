import { useEffect, useRef, useState, type ReactNode } from "react";
import type { RouteObject } from "react-router";
import { Link, useFetcher, useLoaderData } from "react-router";
import { useSession } from "@/entities/session";
import type { AffectedBooking, Booking, Slot } from "@/shared/api/pages";
import { formatDuration, formatRange } from "@/shared/lib/time";
import { Alert, ErrorMessage } from "@/shared/ui/ErrorMessage";
import { Page } from "@/shared/ui/Page";
import panel from "@/shared/ui/Panel.module.css";
import { refusalMessage, refusals, SlotList, SlotRange, type SlotRangeData } from "@/widgets/slot-picker";
import { Status } from "@/shared/ui/Status";
import { bookAction, slotsLoader, type BookAnswer, type SlotsData } from "./model";

// T36: a service's slots and booking. Stories "Customer views open slots for a service and date range" and
// "Customer books a slot and gets a confirmation"; R2 (both zones, elapsed duration), R3, R4, R7, R8 / ADR 0005.
// Wording in specs/09-ui.md.

interface Review {
  slot: Slot;
  /** One Idempotency-Key per review: a retry and the R4 confirmation reuse it (T29). */
  key: string;
}

function SlotsPage() {
  const data = useLoaderData<SlotsData>();
  if (data.range === null) {
    // T39a: an old link to a removed service (specs/09-ui.md "Find a slot").
    return (
      <Page title={data.service.name}>
        <p>
          <Link to={`/b/${data.business.id}`}>All services at {data.business.name}</Link>
        </p>
        <p>
          {data.business.name} no longer offers {data.service.name}.
        </p>
      </Page>
    );
  }
  return <OpenSlots {...data} range={data.range} />;
}

function OpenSlots({ business, service, staffNames, range }: SlotsData & { range: SlotRangeData }) {
  const myZone = useSession().user?.timeZone ?? business.timeZone;
  const fetcher = useFetcher<BookAnswer>();
  const [review, setReview] = useState<Review | null>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (review) reviewHeading.current?.focus();
  }, [review]); // review changes only when a slot is picked

  const staffName = (staffId: string) => staffNames[staffId] ?? "a staff member";
  const yourTime = (slot: { startUtc: string; endUtc: string }) =>
    myZone === business.timeZone ? null : formatRange(slot.startUtc, slot.endUtc, myZone);

  // The answer to the current review's latest booking attempt, if any.
  const answer = review && fetcher.data?.key === review.key && fetcher.state === "idle" ? fetcher.data : null;
  const booked = answer && "booked" in answer ? answer.booked : null;
  const error = answer && "error" in answer ? answer.error : null;
  const refused = error && refusals.includes(error.code) ? error : null;

  function book(slot: Slot, key: string, confirm: AffectedBooking[] = []) {
    void fetcher.submit(
      { staffId: slot.staffId, startUtc: slot.startUtc, key, confirm: confirm.map((b) => b.bookingId).join(",") },
      { method: "post" },
    );
  }

  const frame = (children: ReactNode) => (
    <Page title={service.name}>
      <p>
        <Link to={`/b/${business.id}`}>All services at {business.name}</Link>
      </p>
      <SlotRange business={business} range={range}>
        {children}
      </SlotRange>
    </Page>
  );

  if (booked) {
    return frame(
      <section className={panel.panel} aria-labelledby="booked-heading">
        <h2 id="booked-heading">Booked</h2>
        <Status>Your booking is confirmed. A confirmation email is on its way.</Status>
        <BookingLines
          booking={booked}
          serviceName={service.name}
          staffName={staffName(booked.staffId)}
          yourTime={yourTime(booked)}
        />
        <button type="button" className={panel.secondary} onClick={() => setReview(null)}>
          Book another time
        </button>
      </section>,
    );
  }

  if (review && !refused) {
    const affected =
      error?.code === "ConfirmationRequired"
        ? ((error.details.affectedBookings as AffectedBooking[] | undefined) ?? [])
        : [];
    const submitting = fetcher.state !== "idle";
    return frame(
      <section className={panel.panel} aria-labelledby="review-heading">
        <h2 id="review-heading" tabIndex={-1} ref={reviewHeading}>
          Review your booking
        </h2>
        <p>
          {service.name} with {staffName(review.slot.staffId)}
        </p>
        <p>When: {formatRange(review.slot.startUtc, review.slot.endUtc, business.timeZone)}</p>
        {yourTime(review.slot) && <p>Your time: {yourTime(review.slot)}</p>}
        <p>Duration: {formatDuration(review.slot.startUtc, review.slot.endUtc)}</p>
        <p>Price: {service.price}</p>
        {affected.length > 0 ? (
          <RebookWarning
            businessName={business.name}
            bookings={affected}
            describe={(b) => {
              const own = yourTime(b);
              return (
                `${formatRange(b.startUtc, b.endUtc, business.timeZone)} with ${staffName(b.staffId)}` +
                (own ? `. Your time: ${own}` : "")
              );
            }}
          />
        ) : (
          error && <ErrorMessage error={error} />
        )}
        <div className={panel.actions}>
          <button
            type="button"
            className={panel.primary}
            disabled={submitting}
            onClick={() => book(review.slot, review.key, affected)}
          >
            {submitting ? "Booking…" : affected.length > 0 ? "Book anyway" : "Book"}
          </button>
          <button type="button" className={panel.secondary} onClick={() => setReview(null)}>
            Choose another time
          </button>
        </div>
      </section>,
    );
  }

  return frame(
    <>
      {refused && review && (
        <Alert>
          <p>{refusalMessage(refused, review.slot, business, staffName(review.slot.staffId))}</p>
        </Alert>
      )}
      <SlotList
        slots={range.slots}
        business={business}
        myZone={myZone}
        staffNames={staffNames}
        onPick={(slot) => setReview({ slot, key: crypto.randomUUID() })}
      />
    </>,
  );
}

/** R4: the bookings that still stand, and that the customer must contact the business to cancel them. */
function RebookWarning({
  businessName,
  bookings,
  describe,
}: {
  businessName: string;
  bookings: AffectedBooking[];
  describe: (b: AffectedBooking) => string;
}) {
  const several = bookings.length > 1;
  return (
    <div className={panel.warning}>
      <p>
        {several
          ? `You already have bookings with ${businessName} that are too close to cancel online. They still stand if you book this one:`
          : `You already have a booking with ${businessName} that is too close to cancel online. It still stands if you book this one:`}
      </p>
      <ul>
        {bookings.map((b) => (
          <li key={b.bookingId}>{describe(b)}</li>
        ))}
      </ul>
      <p>{several ? `To cancel them, contact ${businessName}.` : `To cancel it, contact ${businessName}.`}</p>
    </div>
  );
}

function BookingLines({
  booking,
  serviceName,
  staffName,
  yourTime,
}: {
  booking: Booking;
  serviceName: string;
  staffName: string;
  yourTime: string | null;
}) {
  return (
    <>
      <p>
        {serviceName} with {staffName}
      </p>
      <p>When: {formatRange(booking.startUtc, booking.endUtc, booking.businessTimeZone)}</p>
      {yourTime && <p>Your time: {yourTime}</p>}
      <p>Duration: {formatDuration(booking.startUtc, booking.endUtc)}</p>
    </>
  );
}

export const serviceSlotsRoute: RouteObject = {
  path: "/b/:businessId/services/:serviceId",
  loader: slotsLoader,
  action: bookAction,
  element: <SlotsPage />,
};
