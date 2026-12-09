import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs, RouteObject } from "react-router";
import { Form, useFetcher, useLoaderData, useNavigate } from "react-router";
import { businessRole, session, useSession } from "@/entities/session";
import { ApiError } from "@/shared/api/client";
import {
  allPages,
  pageQuery,
  type AffectedBooking,
  type Booking,
  type Business,
  type Page as ListPage,
  type Service,
  type Slot,
  type Staff,
} from "@/shared/api/pages";
import type { components } from "@/shared/api/schema";
import { formatDuration, formatRange } from "@/shared/lib/time";
import { Alert, ErrorMessage } from "@/shared/ui/ErrorMessage";
import fieldStyles from "@/shared/ui/Field.module.css";
import { fieldErrors } from "@/shared/ui/Field";
import formStyles from "@/shared/ui/Form.module.css";
import { Page } from "@/shared/ui/Page";
import panel from "@/shared/ui/Panel.module.css";
import { insideNotice, NoticeOption, overrideNote } from "@/widgets/managed-booking";
import {
  loadSlotRange,
  refusalMessage,
  refusals,
  SlotList,
  SlotRange,
  type SlotRangeData,
} from "@/widgets/slot-picker";

// T41: stories "Staff or owner books on behalf of a customer" and "Owner or staff overrides the minimum notice period"
// (createBooking with customerEmail and overrideMinimumNotice; listSlots with ignoreMinimumNotice): the service, the
// override option, the customer's email and the shared slot picker (the owner's shows every staff member who performs
// the service; staff only their own), then a review. R4: the customer's bookings inside the window still stand.
// Wording in specs/09-ui.md "Book for a customer".

type ServiceDetail = components["schemas"]["ServiceDetail"];

interface BookData {
  business: Business;
  services: Service[];
  staffNames: Record<string, string>;
  owner: boolean;
  /** The chosen service, if any. */
  service: ServiceDetail | null;
  /** "Show times" was pressed with no service chosen. */
  serviceMissing: boolean;
  notice: boolean;
  /** A staff member (not the owner) who doesn't perform the chosen service. */
  notPerformed: boolean;
  /** The staff ids whose slots are shown (the owner's: everyone's). */
  staffId: string | null;
  range: SlotRangeData | null;
}

async function bookLoader({ params, request }: LoaderFunctionArgs): Promise<BookData> {
  const businessId = params.businessId ?? "";
  const role = await businessRole(businessId);
  const url = new URL(request.url);
  const serviceId = url.searchParams.get("service") ?? "";
  const serviceMissing = url.searchParams.has("service") && !serviceId;
  const notice = url.searchParams.get("notice") === "1";
  const signal = request.signal;
  const id = encodeURIComponent(businessId);
  const [business, services, staff, service] = await Promise.all([
    session.authFetch<Business>(`/v1/businesses/${id}`, { signal }),
    allPages((cursor) =>
      session.authFetch<ListPage<Service>>(`/v1/businesses/${id}/services${pageQuery(cursor)}`, { signal }),
    ),
    allPages((cursor) =>
      session.authFetch<ListPage<Staff>>(`/v1/businesses/${id}/staff${pageQuery(cursor)}`, { signal }),
    ),
    serviceId ? session.authFetch<ServiceDetail>(`/v1/services/${encodeURIComponent(serviceId)}`, { signal }) : null,
  ]);
  // The owner books with anyone; staff only with themselves (specs/07-nfr.md).
  const staffId = role.owner ? null : role.staffId;
  const notPerformed = service !== null && staffId !== null && !service.staff.some((s) => s.staffId === staffId);
  const range =
    service && !notPerformed
      ? await loadSlotRange(service.id, business, url, signal, staffId ?? undefined, notice)
      : null;
  const staffNames = Object.fromEntries(staff.map((s) => [s.staffId, s.name]));
  return {
    business,
    services,
    staffNames,
    owner: role.owner,
    service,
    serviceMissing,
    notice,
    notPerformed,
    staffId,
    range,
  };
}

interface BookRequest {
  /** The review's Idempotency-Key (T29): a retry and the R4 confirmation reuse it. */
  key: string;
  serviceId: string;
  staffId: string;
  startUtc: string;
  customerEmail: string;
  override: boolean;
  confirm: string[];
}

type BookAnswer = { key: string } & ({ booked: Booking } | { error: ApiError });

async function bookAction({ request }: ActionFunctionArgs): Promise<BookAnswer> {
  const sent = (await request.json()) as BookRequest;
  try {
    const booked = await session.authFetch<Booking>("/v1/bookings", {
      method: "POST",
      headers: { "Idempotency-Key": sent.key },
      body: {
        serviceId: sent.serviceId,
        staffId: sent.staffId,
        startUtc: sent.startUtc,
        customerEmail: sent.customerEmail,
        ...(sent.override ? { overrideMinimumNotice: true } : {}),
        ...(sent.confirm.length > 0 ? { confirm: { affectedBookingIds: sent.confirm } } : {}),
      },
      signal: request.signal,
    });
    return { key: sent.key, booked };
  } catch (error) {
    if (error instanceof ApiError) return { key: sent.key, error };
    throw error;
  }
}

const CUSTOMER_NOT_FOUND = "There's no account with that email. Ask the customer to sign up first.";
/** The API refuses booking for yourself "on behalf" (403); said next to the email (T41). */
const OWN_EMAIL = "That's your own email. To book for yourself, use your business page.";

function BookPage() {
  const data = useLoaderData<BookData>();
  const { business, services, service, serviceMissing, notice, notPerformed, range } = data;

  const choice = (
    <>
      <div className={fieldStyles.field}>
        <label htmlFor="service">Service</label>
        <select
          id="service"
          name="service"
          defaultValue={service?.id ?? ""}
          aria-invalid={serviceMissing ? true : undefined}
          aria-describedby={serviceMissing ? "service-error" : undefined}
        >
          {!service && <option value="">Choose a service</option>}
          {services.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        {serviceMissing && (
          <p id="service-error" className={fieldStyles.error}>
            Choose a service.
          </p>
        )}
      </div>
      <NoticeOption minNoticeMinutes={business.minNoticeMinutes} checked={notice} />
    </>
  );

  return (
    <Page title="Book for a customer">
      {range === null && (
        <Form method="get" className={formStyles.form} key={`${service?.id}-${notice}`}>
          {choice}
          <button type="submit">Show times</button>
        </Form>
      )}
      {notPerformed && service && <p>You don't perform {service.name}.</p>}
      {service && range && (
        <Booker
          key={service.id}
          data={data}
          service={service}
          range={range}
          frame={(children) => (
            <SlotRange
              business={business}
              range={range}
              fields={choice}
              query={{ service: service.id, ...(notice ? { notice: "1" } : {}) }}
            >
              {children}
            </SlotRange>
          )}
        />
      )}
    </Page>
  );
}

interface BookerProps {
  data: BookData;
  service: ServiceDetail;
  range: SlotRangeData;
  frame: (children: ReactNode) => ReactNode;
}

/** The customer's email, the slots and the review, for one service. */
function Booker({ data, service, range, frame }: BookerProps) {
  const { business, staffNames, owner, notice } = data;
  const user = useSession().user;
  const myZone = user?.timeZone ?? business.timeZone;
  const fetcher = useFetcher<BookAnswer>();
  const navigate = useNavigate();
  const emailInput = useRef<HTMLInputElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const [email, setEmail] = useState("");
  const [emailMissing, setEmailMissing] = useState(false);
  const [review, setReview] = useState<{ slot: Slot; key: string; email: string; inside: boolean } | null>(null);

  const answer = review && fetcher.data?.key === review.key && fetcher.state === "idle" ? fetcher.data : null;
  const booked = answer && "booked" in answer ? answer.booked : null;
  const error = answer && "error" in answer ? answer.error : null;
  const refused = error && refusals.includes(error.code) ? error : null;
  const ownEmail =
    error?.code === "Forbidden" && review !== null && review.email.toLowerCase() === user?.email.toLowerCase();
  const emailProblem = emailMissing
    ? "Enter the customer's email."
    : error?.code === "CustomerNotFound"
      ? CUSTOMER_NOT_FOUND
      : ownEmail
        ? OWN_EMAIL
        : fieldErrors(error).customerEmail;
  const reviewing = review && !refused && !emailProblem;
  const affected =
    error?.code === "ConfirmationRequired"
      ? ((error.details.affectedBookings as AffectedBooking[] | undefined) ?? [])
      : [];
  const staffName = (id: string) => staffNames[id] ?? "a staff member";

  useEffect(() => {
    if (booked) {
      void navigate(`/manage/bookings/${booked.id}`, {
        state: { message: "The booking has been made. A confirmation email is on its way to the customer." },
      });
    }
  }, [booked, navigate]);
  useEffect(() => {
    if (emailProblem) emailInput.current?.focus();
  }, [emailProblem, answer]);
  useEffect(() => {
    if (review) reviewHeading.current?.focus();
  }, [review]);

  function pick(slot: Slot) {
    const customerEmail = email.trim();
    setEmailMissing(!customerEmail);
    if (!customerEmail) {
      setReview(null);
      emailInput.current?.focus();
      return;
    }
    setReview({
      slot,
      key: crypto.randomUUID(),
      email: customerEmail,
      inside: notice && insideNotice(slot.startUtc, business.minNoticeMinutes, Date.now()),
    });
  }

  function book(confirm: string[]) {
    if (!review) return;
    const request: BookRequest = {
      key: review.key,
      serviceId: service.id,
      staffId: review.slot.staffId,
      startUtc: review.slot.startUtc,
      customerEmail: review.email,
      override: notice,
      confirm,
    };
    void fetcher.submit(request as never, { method: "post", encType: "application/json" });
  }

  const shownStaff = owner
    ? staffNames
    : Object.fromEntries(Object.entries(staffNames).filter(([id]) => id === data.staffId));
  const several = affected.length > 1;
  return (
    <>
      <div className={fieldStyles.field}>
        <label htmlFor="customer-email">Customer email</label>
        <input
          id="customer-email"
          ref={emailInput}
          type="email"
          autoComplete="off"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setEmailMissing(false);
            if (error) setReview(null); // a new email is a new attempt; the old answer no longer applies
          }}
          aria-invalid={emailProblem ? true : undefined}
          aria-describedby={emailProblem ? "customer-email-error" : undefined}
        />
        {emailProblem && (
          <p id="customer-email-error" className={fieldStyles.error}>
            {emailProblem}
          </p>
        )}
      </div>
      {reviewing ? (
        <section className={panel.panel} aria-labelledby="review-heading">
          <h2 id="review-heading" tabIndex={-1} ref={reviewHeading}>
            Review the booking
          </h2>
          <p>
            {service.name} with {staffName(review.slot.staffId)} for {review.email}
          </p>
          <p>When: {formatRange(review.slot.startUtc, review.slot.endUtc, business.timeZone)}</p>
          <p>Duration: {formatDuration(review.slot.startUtc, review.slot.endUtc)}</p>
          {review.inside && <p>{overrideNote(business.minNoticeMinutes)}</p>}
          {affected.length > 0 ? (
            <div className={panel.warning}>
              <p>
                {several
                  ? `${review.email} already has bookings with ${business.name} that are too close to cancel online. They still stand if you book this one:`
                  : `${review.email} already has a booking with ${business.name} that is too close to cancel online. It still stands if you book this one:`}
              </p>
              <ul>
                {affected.map((b) => (
                  <li key={b.bookingId}>
                    {formatRange(b.startUtc, b.endUtc, business.timeZone)} with {staffName(b.staffId)}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            error && <ErrorMessage error={error} />
          )}
          <div className={panel.actions}>
            <button
              type="button"
              className={panel.primary}
              disabled={fetcher.state !== "idle"}
              onClick={() => book(affected.map((b) => b.bookingId))}
            >
              {fetcher.state !== "idle" ? "Booking…" : affected.length > 0 ? "Book anyway" : "Book for customer"}
            </button>
            <button type="button" className={panel.secondary} onClick={() => setReview(null)}>
              Choose another time
            </button>
          </div>
        </section>
      ) : (
        frame(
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
              staffNames={shownStaff}
              staffFilter={owner}
              onPick={pick}
            />
          </>,
        )
      )}
    </>
  );
}

export const manageBookRoute: RouteObject = {
  path: "/manage/:businessId/book",
  loader: bookLoader,
  action: bookAction,
  element: <BookPage />,
};
