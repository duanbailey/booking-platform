import { useRef, useState, type FormEvent } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs, RouteObject } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { session } from "@/entities/session";
import { loadStaffMember, MemberIntro, whose, type StaffMember } from "@/entities/staff-member";
import { affectedBookings, ConfirmAffected, listChanged } from "@/features/confirm-affected";
import { ApiError } from "@/shared/api/client";
import type { Page as ListPage } from "@/shared/api/pages";
import type { components } from "@/shared/api/schema";
import { formatDate, formatRange, utcOfLocal } from "@/shared/lib/time";
import { ErrorMessage } from "@/shared/ui/ErrorMessage";
import { fieldErrors, TextField, useFocusFirstInvalid } from "@/shared/ui/Field";
import { Page } from "@/shared/ui/Page";
import panel from "@/shared/ui/Panel.module.css";
import { Status } from "@/shared/ui/Status";
import styles from "./TimeOff.module.css";

// T40: story "Staff or owner blocks time off, which handles existing bookings" (R6): time off that hasn't ended, with
// Show more (listTimeOff); block time off entered in the business's zone (createTimeOff, R2), with the R6 confirm step
// for bookings it would cancel (reason TimeOff); remove time off without asking (deleteTimeOff can't affect bookings).
// Wording in specs/09-ui.md "Time off".

type TimeOff = components["schemas"]["TimeOff"];

interface TimeOffData {
  member: StaffMember;
  first: ListPage<TimeOff>;
  /** The list's address without a cursor, for Show more. */
  path: `/v1/${string}`;
}

async function timeOffLoader({ params, request }: LoaderFunctionArgs): Promise<TimeOffData> {
  const signal = request.signal;
  const member = await loadStaffMember(params.staffId ?? "", signal);
  const path =
    `/v1/staff/${encodeURIComponent(member.staffId)}/time-off?from=${encodeURIComponent(new Date().toISOString())}&limit=50` as const;
  const first = await session.authFetch<ListPage<TimeOff>>(path, { signal });
  return { member, first, path };
}

type TimeOffRequest =
  | { intent: "block"; key: string; confirm: string[]; startUtc: string; endUtc: string }
  | { intent: "remove"; key: string; timeOffId: string };

type TimeOffAnswer = TimeOffRequest & ({ done: true } | { error: ApiError });

async function timeOffAction({ params, request }: ActionFunctionArgs): Promise<TimeOffAnswer> {
  await session.start();
  const sent = (await request.json()) as TimeOffRequest;
  const signal = request.signal;
  try {
    if (sent.intent === "block") {
      const confirm = sent.confirm.length > 0 ? { confirm: { affectedBookingIds: sent.confirm } } : {};
      await session.authFetch(`/v1/staff/${encodeURIComponent(params.staffId ?? "")}/time-off`, {
        method: "POST",
        body: { startUtc: sent.startUtc, endUtc: sent.endUtc, ...confirm },
        signal,
      });
    } else {
      await session.authFetch(`/v1/time-off/${encodeURIComponent(sent.timeOffId)}`, { method: "DELETE", signal });
    }
    return { ...sent, done: true };
  } catch (error) {
    if (error instanceof ApiError) return { ...sent, error };
    throw error;
  }
}

/** endUtc's problem in the app's words: the API's message names its field (specs/09-ui.md "Time off"). */
const END_BEFORE_START = "The end must be after the start.";

type Problems = Partial<Record<"fromDate" | "fromTime" | "toDate" | "toTime", string>>;

/** The instant of a local date and time, or the problem with them (R2: a time skipped by spring-forward). */
function instant(date: string, time: string, zone: string, problems: Problems, which: "from" | "to"): string | null {
  if (!date) problems[`${which}Date`] = "Enter a date.";
  if (!time) problems[`${which}Time`] = "Enter a time.";
  if (!date || !time) return null;
  const utc = utcOfLocal(date, time, zone);
  if (utc === null)
    problems[`${which}Time`] = `That time doesn't exist on ${formatDate(date)} because the clocks go forward.`;
  return utc;
}

function TimeOffPage() {
  const { member, first, path } = useLoaderData<TimeOffData>();
  return (
    <Page title={whose(member, "time off")}>
      <MemberIntro member={member} other="availability" />
      <TimeOffSections key={member.staffId} member={member} first={first} path={path} />
    </Page>
  );
}

function TimeOffSections({ member, first, path }: TimeOffData) {
  const fetcher = useFetcher<TimeOffAnswer>();
  const form = useRef<HTMLFormElement>(null);
  const zone = member.business.timeZone;
  const [attempt, setAttempt] = useState<string | null>(null);
  const [problems, setProblems] = useState<Problems>({});
  const [checked, setChecked] = useState<object | null>(null);
  // Further pages, kept only while the first page is the one they followed (a reload starts the list afresh).
  const [more, setMore] = useState<{ after: ListPage<TimeOff>; page: ListPage<TimeOff> } | null>(null);
  const [moreError, setMoreError] = useState<unknown>(null);

  const answer = attempt && fetcher.state === "idle" && fetcher.data?.key === attempt ? fetcher.data : null;
  useFocusFirstInvalid(form, checked ?? answer);
  const done = answer && "done" in answer ? answer : null;
  const blocking = answer?.intent === "block" ? answer : null;
  const blockError = blocking && "error" in blocking ? blocking.error : null;
  const removeError = answer?.intent === "remove" && "error" in answer ? answer.error : null;
  const affected = affectedBookings(blockError);
  const fields = fieldErrors(blockError);
  const busy = fetcher.state !== "idle";
  const extra = more?.after === first ? more.page : null;
  const items = [...first.items, ...(extra?.items ?? [])];
  const next = extra ? extra.nextCursor : first.nextCursor;

  async function showMore() {
    if (next === null) return;
    setMoreError(null);
    try {
      const page = await session.authFetch<ListPage<TimeOff>>(
        `${path}&cursor=${encodeURIComponent(next)}` as `/v1/${string}`,
      );
      setMore({ after: first, page: { items: [...(extra?.items ?? []), ...page.items], nextCursor: page.nextCursor } });
    } catch (e) {
      setMoreError(e);
    }
  }

  function submit(request: TimeOffRequest) {
    setAttempt(request.key);
    void fetcher.submit(request as never, { method: "post", encType: "application/json" });
  }

  function block(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (name: string) => String(data.get(name) ?? "");
    const found: Problems = {};
    const startUtc = instant(value("fromDate"), value("fromTime"), zone, found, "from");
    const endUtc = instant(value("toDate"), value("toTime"), zone, found, "to");
    setProblems(found);
    setChecked({});
    if (startUtc === null || endUtc === null) {
      setAttempt(null);
      return;
    }
    submit({ intent: "block", key: crypto.randomUUID(), confirm: [], startUtc, endUtc });
  }

  return (
    <>
      {done && <Status>{done.intent === "block" ? "Time off has been blocked." : "Time off has been removed."}</Status>}
      <section aria-labelledby="upcoming-heading">
        <h2 id="upcoming-heading">Upcoming time off</h2>
        {removeError && <ErrorMessage error={removeError} />}
        {items.length === 0 ? (
          <p>No upcoming time off.</p>
        ) : (
          <ul aria-labelledby="upcoming-heading" className={styles.list}>
            {items.map((t) => {
              const range = formatRange(t.startUtc, t.endUtc, zone);
              return (
                <li key={t.id}>
                  <span>{range}</span>
                  <button
                    type="button"
                    className={panel.secondary}
                    aria-label={`Remove time off ${range}`}
                    disabled={busy}
                    onClick={() => submit({ intent: "remove", key: crypto.randomUUID(), timeOffId: t.id })}
                  >
                    Remove
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {moreError !== null && <ErrorMessage error={moreError} />}
        {next !== null && (
          <p>
            <button type="button" className={panel.secondary} onClick={showMore}>
              Show more
            </button>
          </p>
        )}
      </section>
      {/* Remounted after time off is blocked, so the form starts empty. */}
      <form
        key={done?.intent === "block" ? done.key : "form"}
        ref={form}
        noValidate
        onSubmit={block}
        aria-labelledby="block-heading"
        className={styles.form}
      >
        <h2 id="block-heading">Block time off</h2>
        <div className={styles.pair}>
          <TextField label="From date" name="fromDate" type="date" autoComplete="off" error={problems.fromDate} />
          <TextField
            label="From time"
            name="fromTime"
            type="time"
            autoComplete="off"
            error={problems.fromTime ?? fields.startUtc}
          />
        </div>
        <div className={styles.pair}>
          <TextField label="To date" name="toDate" type="date" autoComplete="off" error={problems.toDate} />
          <TextField
            label="To time"
            name="toTime"
            type="time"
            autoComplete="off"
            error={problems.toTime ?? (fields.endUtc && END_BEFORE_START)}
          />
        </div>
        {blockError && !fields.startUtc && !fields.endUtc && affected.length === 0 && (
          <ErrorMessage error={blockError} />
        )}
        {blocking && affected.length > 0 ? (
          <ConfirmAffected
            intro="Blocking this time off cancels these bookings:"
            bookings={affected}
            describe={(b) => formatRange(b.startUtc, b.endUtc, zone)}
            note="Their customers will be told."
            confirmLabel={`Block time off and cancel ${affected.length} ${affected.length === 1 ? "booking" : "bookings"}`}
            cancelLabel="Don't block this time"
            changed={listChanged(blocking.confirm, affected)}
            busy={busy}
            onConfirm={(ids) =>
              submit({
                intent: "block",
                key: blocking.key,
                confirm: ids,
                startUtc: blocking.startUtc,
                endUtc: blocking.endUtc,
              })
            }
            onCancel={() => setAttempt(null)}
          />
        ) : (
          <button type="submit" className={panel.primary} disabled={busy}>
            {busy ? "Blocking…" : "Block time off"}
          </button>
        )}
      </form>
    </>
  );
}

export const staffTimeOffRoute: RouteObject = {
  path: "/staff/:staffId/time-off",
  loader: timeOffLoader,
  action: timeOffAction,
  element: <TimeOffPage />,
};
