import { useEffect, useId, useRef } from "react";
import fieldStyles from "@/shared/ui/Field.module.css";
import panel from "@/shared/ui/Panel.module.css";
import styles from "./Availability.module.css";

// T40: a list of local time ranges as From and To time fields, with Remove and "Add hours": a weekday's hours and a
// date exception's (R8). Each set of hours bounds an appointment on its own, so touching ones stay separate (ADR 0011).

export interface HoursRow {
  /** Identifies the row on screen only. */
  id: string;
  start: string;
  end: string;
}

/** Problems with a row's fields, e.g. "Enter a time.". */
export type RowErrors = Record<string, { start?: string; end?: string }>;

let lastRow = 0;

export function newRow(start = "", end = ""): HoursRow {
  lastRow += 1;
  return { id: `hours-${lastRow}`, start, end };
}

/** "Enter a time." for each empty field; none when every row is filled in. */
export function emptyTimes(rows: HoursRow[]): RowErrors {
  const errors: RowErrors = {};
  for (const row of rows) {
    if (!row.start || !row.end) {
      errors[row.id] = {
        ...(row.start ? {} : { start: "Enter a time." }),
        ...(row.end ? {} : { end: "Enter a time." }),
      };
    }
  }
  return errors;
}

/** The note shown where hours are entered (R8, ADR 0011; specs/09-ui.md "Availability"). */
export const TOUCHING_NOTE =
  "An appointment must fit inside one set of hours: 10:00-12:00 and 12:00-13:00 stay separate. " +
  "For one continuous period, enter one set of hours.";

interface HoursEditorProps {
  rows: HoursRow[];
  onChange: (rows: HoursRow[]) => void;
  /** The accessible name of the nth set of hours (from 1), e.g. "Monday, hours 1". */
  rowLabel: (n: number) => string;
  /** The accessible names of the buttons, which start with their text: e.g. "Add hours on Monday" and
   * "Remove Monday, hours 1", so a list of the page's buttons tells them apart. */
  addLabel: string;
  removeLabel: (n: number) => string;
  errors: RowErrors;
  /** Shown when there are no rows, e.g. "Not available". */
  empty?: string;
}

export function HoursEditor({ rows, onChange, rowLabel, addLabel, removeLabel, errors, empty }: HoursEditorProps) {
  const list = useRef<HTMLDivElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const focusRow = useRef<string | null>(null);

  useEffect(() => {
    if (focusRow.current === null) return;
    list.current?.querySelector<HTMLInputElement>(`[data-row="${focusRow.current}"] input`)?.focus();
    focusRow.current = null;
  });

  function addRow() {
    const row = newRow();
    focusRow.current = row.id;
    onChange([...rows, row]);
  }

  function removeRow(id: string) {
    onChange(rows.filter((r) => r.id !== id));
    add.current?.focus();
  }

  const update = (id: string, change: Partial<HoursRow>) =>
    onChange(rows.map((r) => (r.id === id ? { ...r, ...change } : r)));

  return (
    <div ref={list}>
      {rows.length === 0 && empty && <p className={styles.none}>{empty}</p>}
      {rows.map((row, i) => (
        <div key={row.id} role="group" aria-label={rowLabel(i + 1)} data-row={row.id} className={styles.row}>
          <TimeField
            label="From"
            value={row.start}
            error={errors[row.id]?.start}
            onChange={(start) => update(row.id, { start })}
          />
          <TimeField
            label="To"
            value={row.end}
            error={errors[row.id]?.end}
            onChange={(end) => update(row.id, { end })}
          />
          <button
            type="button"
            className={`${panel.secondary} ${styles.remove}`}
            aria-label={removeLabel(i + 1)}
            onClick={() => removeRow(row.id)}
          >
            Remove
          </button>
        </div>
      ))}
      <button type="button" ref={add} className={panel.secondary} aria-label={addLabel} onClick={addRow}>
        Add hours
      </button>
    </div>
  );
}

function TimeField({
  label,
  value,
  error,
  onChange,
}: {
  label: string;
  value: string;
  error?: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className={fieldStyles.field}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="time"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error && (
        <p id={`${id}-error`} className={fieldStyles.error}>
          {error}
        </p>
      )}
    </div>
  );
}
