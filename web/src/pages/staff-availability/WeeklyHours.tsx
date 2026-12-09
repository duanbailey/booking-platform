import { useRef, useState, type FormEvent } from "react";
import { useFetcher } from "react-router";
import { whose, type StaffMember } from "@/entities/staff-member";
import { affectedBookings, ConfirmAffected, listChanged } from "@/features/confirm-affected";
import { formatRange } from "@/shared/lib/time";
import { Alert, ErrorMessage } from "@/shared/ui/ErrorMessage";
import { fieldErrors, useFocusFirstInvalid } from "@/shared/ui/Field";
import panel from "@/shared/ui/Panel.module.css";
import { Status } from "@/shared/ui/Status";
import styles from "./Availability.module.css";
import { emptyTimes, HoursEditor, newRow, TOUCHING_NOTE, type HoursRow, type RowErrors } from "./HoursEditor";
import type { AvailabilityAnswer, WeeklyAvailability, WeeklyBlock } from "./model";

// T40: story "Staff member has weekly recurring availability" (R8): each day's hours, saved as a whole week
// (setWeeklyAvailability); bookings the new hours would leave outside go through the R6 confirm step and are
// cancelled with reason AvailabilityChanged. Wording in specs/09-ui.md "Availability".

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
type Day = (typeof DAYS)[number];
type Week = Record<Day, HoursRow[]>;

function toWeek(weekly: WeeklyAvailability): Week {
  const week = Object.fromEntries(DAYS.map((d) => [d, [] as HoursRow[]])) as Week;
  for (const b of weekly.blocks) week[b.dayOfWeek].push(newRow(b.startLocal, b.endLocal));
  return week;
}

/** The week as the API takes it: Monday first, each day's hours in the order shown. */
function toBlocks(week: Week): WeeklyBlock[] {
  return DAYS.flatMap((d) => week[d].map((r) => ({ dayOfWeek: d, startLocal: r.start, endLocal: r.end })));
}

/** The same hours on each day, whatever their order. */
function sameWeek(a: WeeklyBlock[], b: WeeklyBlock[]): boolean {
  const key = (blocks: WeeklyBlock[]) =>
    blocks
      .map((x) => `${x.dayOfWeek} ${x.startLocal}-${x.endLocal}`)
      .sort()
      .join(",");
  return key(a) === key(b);
}

export function WeeklyHours({ member, saved }: { member: StaffMember; saved: WeeklyAvailability }) {
  const fetcher = useFetcher<AvailabilityAnswer>();
  const form = useRef<HTMLFormElement>(null);
  const [week, setWeek] = useState(() => toWeek(saved));
  const [errors, setErrors] = useState<RowErrors>({});
  const [checked, setChecked] = useState<object | null>(null);
  const [nothingToSave, setNothingToSave] = useState(false);
  const [attempt, setAttempt] = useState<string | null>(null);
  useFocusFirstInvalid(form, checked);

  const answer = attempt && fetcher.state === "idle" && fetcher.data?.key === attempt ? fetcher.data : null;
  const error = answer && "error" in answer ? answer.error : null;
  const affected = affectedBookings(error);
  const blocksError = fieldErrors(error).blocks;
  const busy = fetcher.state !== "idle";

  function send(blocks: WeeklyBlock[], confirm: string[], key: string) {
    void fetcher.submit({ intent: "weekly", key, confirm, blocks } as never, {
      method: "post",
      encType: "application/json",
    });
  }

  /** "Keep the current hours": nothing is saved, and the saved hours are shown again. */
  function keepSaved() {
    setWeek(toWeek(saved));
    setErrors({});
    setAttempt(null);
  }

  function save(event: FormEvent) {
    event.preventDefault();
    const empty = emptyTimes(DAYS.flatMap((d) => week[d]));
    setErrors(empty);
    setChecked({});
    const blocks = toBlocks(week);
    const unchanged = Object.keys(empty).length === 0 && sameWeek(blocks, saved.blocks);
    setNothingToSave(unchanged);
    if (Object.keys(empty).length > 0 || unchanged) {
      setAttempt(null);
      return;
    }
    const key = crypto.randomUUID();
    setAttempt(key);
    send(blocks, [], key);
  }

  return (
    <section aria-labelledby="weekly-heading">
      <h2 id="weekly-heading">Weekly hours</h2>
      <p>{TOUCHING_NOTE}</p>
      <form ref={form} noValidate onSubmit={save}>
        {DAYS.map((d) => (
          <fieldset key={d} className={styles.day}>
            <legend>{d}</legend>
            <HoursEditor
              rows={week[d]}
              onChange={(rows) => setWeek({ ...week, [d]: rows })}
              rowLabel={(n) => `${d}, hours ${n}`}
              addLabel={`Add hours on ${d}`}
              removeLabel={(n) => `Remove ${d}, hours ${n}`}
              errors={errors}
              empty="Not available"
            />
          </fieldset>
        ))}
        {nothingToSave && <Status>There are no changes to save.</Status>}
        {answer && "done" in answer && <Status>{whose(member, "weekly hours")} have been saved.</Status>}
        {blocksError && (
          <Alert>
            <p>{blocksError}</p>
          </Alert>
        )}
        {error && !blocksError && affected.length === 0 && <ErrorMessage error={error} />}
        {answer?.intent === "weekly" && affected.length > 0 ? (
          <ConfirmAffected
            intro="Saving these hours cancels these bookings, which would fall outside them:"
            bookings={affected}
            describe={(b) => formatRange(b.startUtc, b.endUtc, member.business.timeZone)}
            note="Their customers will be told."
            confirmLabel={`Save and cancel ${affected.length} ${affected.length === 1 ? "booking" : "bookings"}`}
            cancelLabel="Keep the current hours"
            changed={listChanged(answer.confirm, affected)}
            busy={busy}
            onConfirm={(ids) => send(answer.blocks, ids, answer.key)}
            onCancel={keepSaved}
          />
        ) : (
          <button type="submit" className={panel.primary} disabled={busy}>
            {busy ? "Saving…" : "Save weekly hours"}
          </button>
        )}
      </form>
    </section>
  );
}
