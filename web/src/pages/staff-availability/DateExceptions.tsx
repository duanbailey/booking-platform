import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useFetcher } from "react-router";
import { session } from "@/entities/session";
import type { StaffMember } from "@/entities/staff-member";
import { affectedBookings, ConfirmAffected, listChanged } from "@/features/confirm-affected";
import type { Page } from "@/shared/api/pages";
import { formatDate, formatRange, todayIn } from "@/shared/lib/time";
import { Alert, ErrorMessage } from "@/shared/ui/ErrorMessage";
import fieldStyles from "@/shared/ui/Field.module.css";
import { fieldErrors, TextField, useFocusFirstInvalid } from "@/shared/ui/Field";
import panel from "@/shared/ui/Panel.module.css";
import { Status } from "@/shared/ui/Status";
import styles from "./Availability.module.css";
import { emptyTimes, HoursEditor, newRow, TOUCHING_NOTE, type HoursRow, type RowErrors } from "./HoursEditor";
import type { AvailabilityAnswer, DateException } from "./model";

// T40: story "Staff member has … date exceptions" (R8): exceptions from today with Show more; add or edit one
// (setDateException: not available all day, or different hours) and remove one (deleteDateException), each with the
// R6 confirm step when the API lists bookings it would cancel. Wording in specs/09-ui.md "Availability".

type Fetcher = ReturnType<typeof useFetcher<AvailabilityAnswer>>;

/** The form open for adding, or for editing one date's exception; `id` tells one opening from another. */
type Editing = { id: string; exception: DateException | null };

const count = (n: number) => `${n} ${n === 1 ? "booking" : "bookings"}`;

function describeHours(e: DateException): string {
  return e.unavailable ? "Not available" : e.ranges.map((r) => `${r.startLocal}-${r.endLocal}`).join(", ");
}

interface DateExceptionsProps {
  member: StaffMember;
  first: Page<DateException>;
  path: `/v1/${string}`;
}

export function DateExceptions({ member, first, path }: DateExceptionsProps) {
  const fetcher = useFetcher<AvailabilityAnswer>();
  const addButton = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [attempt, setAttempt] = useState<string | null>(null);
  // Further pages, kept only while the first page is the one they followed (a reload starts the list afresh).
  const [more, setMore] = useState<{ after: Page<DateException>; page: Page<DateException> } | null>(null);
  const [moreError, setMoreError] = useState<unknown>(null);

  const answer = attempt && fetcher.state === "idle" && fetcher.data?.key === attempt ? fetcher.data : null;
  // This section's changes only (weekly hours have their own fetcher).
  const done = answer && "done" in answer && answer.intent !== "weekly" ? answer : null;
  const extra = more?.after === first ? more.page : null;
  const items = [...first.items, ...(extra?.items ?? [])];
  const next = extra ? extra.nextCursor : first.nextCursor;
  const formOpen = editing !== null && !(done?.intent === "exception" && done.form === editing.id);
  const removing = answer?.intent === "removeException" ? answer : null;
  const removeAffected = affectedBookings(removing && "error" in removing ? removing.error : null);

  async function showMore() {
    if (next === null) return;
    setMoreError(null);
    try {
      const page = await session.authFetch<Page<DateException>>(
        `${path}&cursor=${encodeURIComponent(next)}` as `/v1/${string}`,
      );
      setMore({ after: first, page: { items: [...(extra?.items ?? []), ...page.items], nextCursor: page.nextCursor } });
    } catch (e) {
      setMoreError(e);
    }
  }

  function open(exception: DateException | null) {
    setEditing({ id: crypto.randomUUID(), exception });
    setAttempt(null);
  }

  function remove(date: string, confirm: string[] = [], key: string = crypto.randomUUID()) {
    setAttempt(key);
    void fetcher.submit({ intent: "removeException", key, confirm, date } as never, {
      method: "post",
      encType: "application/json",
    });
  }

  return (
    <section aria-labelledby="exceptions-heading">
      <h2 id="exceptions-heading">Date exceptions</h2>
      {done && (
        <Status>
          The exception for {formatDate(done.date)} has been {done.intent === "exception" ? "saved" : "removed"}.
          {done.intent === "exception" && done.date < todayIn(member.business.timeZone) && " Past dates aren't listed."}
        </Status>
      )}
      {removing && "error" in removing && removeAffected.length === 0 && <ErrorMessage error={removing.error} />}
      {items.length === 0 ? (
        <p>No upcoming date exceptions.</p>
      ) : (
        <ul aria-label="Date exceptions" className={styles.list}>
          {items.map((e) => (
            <li key={e.date}>
              <span>
                {formatDate(e.date)}: {describeHours(e)}
              </span>
              <span className={styles.itemActions}>
                <button
                  type="button"
                  className={panel.secondary}
                  aria-label={`Edit ${formatDate(e.date)}`}
                  onClick={() => open(e)}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className={panel.secondary}
                  aria-label={`Remove ${formatDate(e.date)}`}
                  disabled={fetcher.state !== "idle"}
                  onClick={() => remove(e.date)}
                >
                  Remove
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {removing && removeAffected.length > 0 && (
        <ConfirmAffected
          intro="Removing this exception cancels these bookings, which would fall outside the weekly hours:"
          bookings={removeAffected}
          describe={(b) => formatRange(b.startUtc, b.endUtc, member.business.timeZone)}
          note="Their customers will be told."
          confirmLabel={`Remove and cancel ${count(removeAffected.length)}`}
          cancelLabel="Keep the exception"
          changed={listChanged(removing.confirm, removeAffected)}
          busy={fetcher.state !== "idle"}
          onConfirm={(ids) => remove(removing.date, ids, removing.key)}
          onCancel={() => setAttempt(null)}
        />
      )}
      {moreError !== null && <ErrorMessage error={moreError} />}
      {next !== null && (
        <p>
          <button type="button" className={panel.secondary} onClick={showMore}>
            Show more
          </button>
        </p>
      )}
      <p>
        <button type="button" ref={addButton} className={panel.secondary} onClick={() => open(null)}>
          Add a date exception
        </button>
      </p>
      {formOpen && (
        <ExceptionForm
          key={editing.id}
          id={editing.id}
          exception={editing.exception}
          member={member}
          fetcher={fetcher}
          listed={new Set(items.map((e) => e.date))}
          answer={answer?.intent === "exception" ? answer : null}
          onAttempt={setAttempt}
          onCancel={() => {
            setEditing(null);
            addButton.current?.focus();
          }}
        />
      )}
    </section>
  );
}

interface ExceptionFormProps {
  id: string;
  exception: DateException | null;
  member: StaffMember;
  /** The dates with an exception in the list, to warn that saving one replaces it. */
  listed: Set<string>;
  fetcher: Fetcher;
  /** The answer to this form's latest attempt, once it has arrived. */
  answer: Extract<AvailabilityAnswer, { intent: "exception" }> | null;
  onAttempt: (key: string | null) => void;
  onCancel: () => void;
}

function ExceptionForm({ id, exception, member, listed, fetcher, answer, onAttempt, onCancel }: ExceptionFormProps) {
  const headingId = useId();
  const form = useRef<HTMLFormElement>(null);
  const hours = useRef<HTMLDivElement>(null);
  const focusHours = useRef(false);
  const [date, setDate] = useState("");
  const [unavailable, setUnavailable] = useState(exception?.unavailable ?? true);
  const [rows, setRows] = useState<HoursRow[]>(
    () => exception?.ranges.map((r) => newRow(r.startLocal, r.endLocal)) ?? [],
  );
  const [errors, setErrors] = useState<{ date?: string; rows: RowErrors }>({ rows: {} });
  const [checked, setChecked] = useState<object | null>(null);
  useFocusFirstInvalid(form, checked ?? answer);

  // Opening the form moves focus into it: the date to add, or the heading of the date being edited.
  useEffect(() => {
    form.current?.querySelector<HTMLElement>(exception ? "h3" : "input")?.focus();
  }, [exception]);

  useEffect(() => {
    if (!focusHours.current) return;
    focusHours.current = false;
    hours.current?.querySelector("input")?.focus();
  });

  const error = answer && "error" in answer ? answer.error : null;
  const affected = affectedBookings(error);
  const fields = fieldErrors(error);
  const listProblem = fields.ranges ?? fields.unavailable;
  const busy = fetcher.state !== "idle";
  const heading = exception ? `Edit ${formatDate(exception.date)}` : "Add a date exception";

  function chooseHours() {
    setUnavailable(false);
    if (rows.length === 0) {
      focusHours.current = true;
      setRows([newRow()]);
    }
  }

  function send(
    day: string,
    ranges: { startLocal: string; endLocal: string }[] | null,
    confirm: string[],
    key: string,
  ) {
    void fetcher.submit({ intent: "exception", key, confirm, form: id, date: day, ranges } as never, {
      method: "post",
      encType: "application/json",
    });
  }

  function save(event: FormEvent) {
    event.preventDefault();
    const day = exception?.date ?? date;
    const rowErrors = unavailable ? {} : emptyTimes(rows);
    const dateError = day ? undefined : "Enter a date.";
    setErrors({ date: dateError, rows: rowErrors });
    setChecked({});
    if (dateError || Object.keys(rowErrors).length > 0) {
      onAttempt(null);
      return;
    }
    const key = crypto.randomUUID();
    onAttempt(key);
    send(day, unavailable ? null : rows.map((r) => ({ startLocal: r.start, endLocal: r.end })), [], key);
  }

  return (
    <form ref={form} noValidate onSubmit={save} aria-labelledby={headingId} className={panel.panel}>
      <h3 id={headingId} tabIndex={-1}>
        {heading}
      </h3>
      {exception === null && (
        <TextField
          label="Date"
          name="date"
          type="date"
          autoComplete="off"
          error={errors.date ?? fields.date}
          hint={listed.has(date) ? `${formatDate(date)} already has an exception; saving replaces it.` : undefined}
          onChange={setDate}
        />
      )}
      <fieldset className={styles.choice}>
        <legend>Hours on that date</legend>
        <label className={styles.check}>
          <input type="radio" name="kind" checked={unavailable} onChange={() => setUnavailable(true)} />
          Not available all day
        </label>
        <label className={styles.check}>
          <input type="radio" name="kind" checked={!unavailable} onChange={chooseHours} />
          Different hours
        </label>
      </fieldset>
      {!unavailable && (
        <div ref={hours} className={fieldStyles.field}>
          <p>{TOUCHING_NOTE}</p>
          <HoursEditor
            rows={rows}
            onChange={setRows}
            rowLabel={(n) => `Hours ${n}`}
            addLabel="Add hours"
            removeLabel={(n) => `Remove hours ${n}`}
            errors={errors.rows}
          />
        </div>
      )}
      {listProblem && (
        <Alert>
          <p>{listProblem}</p>
        </Alert>
      )}
      {error && !fields.date && !listProblem && affected.length === 0 && <ErrorMessage error={error} />}
      {answer && affected.length > 0 ? (
        <ConfirmAffected
          intro="Saving this exception cancels these bookings, which would fall outside it:"
          bookings={affected}
          describe={(b) => formatRange(b.startUtc, b.endUtc, member.business.timeZone)}
          note="Their customers will be told."
          confirmLabel={`Save and cancel ${count(affected.length)}`}
          cancelLabel="Keep the current hours"
          changed={listChanged(answer.confirm, affected)}
          busy={busy}
          onConfirm={(ids) => send(answer.date, answer.ranges, ids, answer.key)}
          onCancel={onCancel}
        />
      ) : (
        <div className={panel.actions}>
          <button type="submit" className={panel.primary} disabled={busy}>
            {busy ? "Saving…" : "Save exception"}
          </button>
          <button type="button" className={panel.secondary} onClick={onCancel}>
            Cancel
          </button>
        </div>
      )}
    </form>
  );
}
