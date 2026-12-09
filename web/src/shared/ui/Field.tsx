import { useEffect, useId, type ReactNode, type RefObject } from "react";
import { ApiError } from "../api/client";
import styles from "./Field.module.css";

/** A ValidationFailed error's field problems (`details.fields`), or none (specs/04-api.openapi.yaml, Error). */
export function fieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError) || error.code !== "ValidationFailed") return {};
  const fields = error.details.fields;
  return fields && typeof fields === "object" ? (fields as Record<string, string>) : {};
}

interface FrameProps {
  label: string;
  error: string | undefined;
  /** Help shown under the control, e.g. a default (T38). */
  hint?: string;
  children: (control: { id: string; "aria-invalid"?: true; "aria-describedby"?: string }) => ReactNode;
}

/** A label, a control, its hint and its error, linked for assistive technology. */
function FieldFrame({ label, error, hint, children }: FrameProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ");
  return (
    <div className={styles.field}>
      <label htmlFor={id}>{label}</label>
      {children({
        id,
        ...(error ? { "aria-invalid": true } : {}),
        ...(describedBy ? { "aria-describedby": describedBy } : {}),
      })}
      {hint && (
        <p id={hintId} className={styles.hint}>
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className={styles.error}>
          {error}
        </p>
      )}
    </div>
  );
}

interface TextFieldProps {
  label: string;
  name: string;
  type?: "text" | "email" | "password" | "date" | "time" | "number";
  autoComplete: string;
  error?: string;
  required?: boolean;
  defaultValue?: string;
  hint?: string;
  /** e.g. "decimal" for a price typed as text (T38). */
  inputMode?: "decimal" | "numeric";
  /** Called with the value as it changes (T40: a date read before submitting). */
  onChange?: (value: string) => void;
}

/** A text input with its label and error. Forms don't validate in the browser; the API's answer is shown (T34). */
export function TextField({
  label,
  name,
  type = "text",
  autoComplete,
  error,
  required,
  defaultValue,
  hint,
  inputMode,
  onChange,
}: TextFieldProps) {
  return (
    <FieldFrame label={label} error={error} hint={hint}>
      {(control) => (
        <input
          {...control}
          name={name}
          type={type}
          autoComplete={autoComplete}
          required={required}
          defaultValue={defaultValue}
          inputMode={inputMode ?? (type === "number" ? "numeric" : undefined)}
          onChange={onChange && ((e) => onChange(e.target.value))}
        />
      )}
    </FieldFrame>
  );
}

/** A multi-line text field with its label and error (T38: service description). */
export function TextAreaField({
  label,
  name,
  error,
  defaultValue,
}: {
  label: string;
  name: string;
  error?: string;
  defaultValue?: string;
}) {
  return (
    <FieldFrame label={label} error={error}>
      {(control) => <textarea {...control} name={name} rows={4} defaultValue={defaultValue} />}
    </FieldFrame>
  );
}

interface SelectFieldProps {
  label: string;
  name: string;
  options: string[];
  defaultValue: string;
  error?: string;
  required?: boolean;
}

export function SelectField({ label, name, options, defaultValue, error, required }: SelectFieldProps) {
  return (
    <FieldFrame label={label} error={error}>
      {(control) => (
        <select {...control} name={name} defaultValue={defaultValue} required={required}>
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      )}
    </FieldFrame>
  );
}

/** A whole number as a number; anything else as typed, so the API's own message shows (T38). */
export function wholeNumberOrText(value: string): number | string {
  return /^[0-9]+$/.test(value) ? Number(value) : value;
}

/** The mismatch problem when a new password and its confirmation differ (the API has no confirmation field). */
export function passwordMismatch(password: FormDataEntryValue | null, confirm: FormDataEntryValue | null) {
  return password === confirm ? null : "The passwords don't match.";
}

/** Moves focus to the form's first invalid field whenever `answer` (the action's result) changes. */
export function useFocusFirstInvalid(form: RefObject<HTMLFormElement | null>, answer: unknown) {
  useEffect(() => {
    if (answer) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [form, answer]);
}
