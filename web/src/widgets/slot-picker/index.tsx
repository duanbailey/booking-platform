import { useState, type ReactNode } from "react";
import { Form, Link } from "react-router";
import type { Business, Slot } from "@/shared/api/pages";
import { addDays, formatDate, formatRange, formatTimes, localDateOf, rangeDays } from "@/shared/lib/time";
import { fieldErrors, TextField } from "@/shared/ui/Field";
import formStyles from "@/shared/ui/Form.module.css";
import type { SlotRangeData } from "./model";
import styles from "./SlotPicker.module.css";

export { loadSlotRange, refusalMessage, refusals, type SlotRangeData } from "./model";

// The slot picker (T36, shared with T37's reschedule): the date range with Earlier and Later (ADR 0005), and the
// slots grouped by the business's local date, with "Your time" when the viewer's zone differs (R2).

interface SlotRangeProps {
  business: Business;
  range: SlotRangeData;
  children: ReactNode;
  /** More fields of the same form, before the dates (T41: the service and the notice override). */
  fields?: ReactNode;
  /** The page's other query parameters, kept by Earlier and Later (T41). */
  query?: Record<string, string>;
}

/** The business's zone note and the date range form with Earlier and Later, then `children`. */
export function SlotRange({ business, range, children, fields: extra, query = {} }: SlotRangeProps) {
  const { from, to, rangeError } = range;
  const length = Math.max(rangeDays(from, to), 1);
  const fields =
    rangeError?.code === "RangeTooLong" ? { to: "The maximum range is 30 days." } : fieldErrors(rangeError);
  const kept = Object.entries(query)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}&`)
    .join("");
  const shift = (days: number) => `?${kept}from=${addDays(from, days)}&to=${addDays(to, days)}`;
  return (
    <>
      <p>Times are in {business.timeZone}, the business's time zone.</p>
      <Form method="get" className={`${formStyles.form} ${styles.range}`} key={`${from}/${to}`}>
        {extra}
        <TextField label="From" name="from" type="date" autoComplete="off" defaultValue={from} error={fields.from} />
        <TextField label="To" name="to" type="date" autoComplete="off" defaultValue={to} error={fields.to} />
        <button type="submit">Show times</button>
      </Form>
      <p className={styles.paging}>
        <Link to={shift(-length)}>Earlier</Link>
        <Link to={shift(length)}>Later</Link>
      </p>
      {children}
    </>
  );
}

interface SlotListProps {
  slots: Slot[] | null;
  business: Business;
  /** The viewer's own zone; "Your time" shows when it differs from the business's (R2). */
  myZone: string;
  staffNames: Record<string, string>;
  onPick: (slot: Slot) => void;
  /** Offer the staff filter (T36); off when the slots are one staff member's (T37 reschedule). */
  staffFilter?: boolean;
}

/** The slots grouped by date, the empty state, and the staff filter built from the staff who have slots (T36). */
export function SlotList({ slots, business, myZone, staffNames, onPick, staffFilter = true }: SlotListProps) {
  const [chosenStaff, setChosenStaff] = useState("");
  const staffName = (id: string) => staffNames[id] ?? "a staff member";
  const yourTime = (slot: Slot) =>
    myZone === business.timeZone ? null : formatRange(slot.startUtc, slot.endUtc, myZone);

  // Staff who have slots in the range, in listStaff's order (decided 2026-11-27).
  const withSlots = new Set((slots ?? []).map((s) => s.staffId));
  const staffOptions = staffFilter ? Object.keys(staffNames).filter((id) => withSlots.has(id)) : [];
  const shownStaff = staffOptions.includes(chosenStaff) ? chosenStaff : "";
  const shown = (slots ?? []).filter((s) => !shownStaff || s.staffId === shownStaff);
  const byDate = new Map<string, Slot[]>();
  for (const slot of shown) {
    const date = localDateOf(slot.startUtc, business.timeZone);
    byDate.set(date, [...(byDate.get(date) ?? []), slot]);
  }

  return (
    <>
      {slots && slots.length === 0 && <p>No open times in these dates. Try later dates.</p>}
      {staffOptions.length > 0 && (
        <div className={styles.filter}>
          <label htmlFor="staff-filter">Staff</label>
          <select id="staff-filter" value={shownStaff} onChange={(e) => setChosenStaff(e.target.value)}>
            <option value="">Anyone</option>
            {staffOptions.map((id) => (
              <option key={id} value={id}>
                {staffNames[id]}
              </option>
            ))}
          </select>
        </div>
      )}
      {[...byDate].map(([date, daySlots]) => (
        <section key={date} aria-labelledby={`date-${date}`} className={styles.day}>
          <h2 id={`date-${date}`}>{formatDate(date)}</h2>
          <ul className={styles.slots}>
            {daySlots.map((slot) => (
              <li key={`${slot.staffId}-${slot.startUtc}`}>
                <button type="button" className={styles.slot} onClick={() => onPick(slot)}>
                  <span>
                    {formatTimes(slot.startUtc, slot.endUtc, business.timeZone)} with {staffName(slot.staffId)}
                  </span>
                  {yourTime(slot) && <span className={styles.yourTime}>Your time: {yourTime(slot)}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
