import { useEffect, useId, useRef, useState } from "react";
import { useFetcher, useNavigate } from "react-router";
import type { ApiError } from "@/shared/api/client";
import type { AffectedBooking } from "@/shared/api/pages";
import { ErrorMessage } from "@/shared/ui/ErrorMessage";
import panel from "@/shared/ui/Panel.module.css";
import { ConfirmAffected, affectedBookings, listChanged } from "./ConfirmAffected";
import styles from "./RemoveWithConfirm.module.css";

// Removing something whose removal may cancel bookings (R6): staff (T39) and services (T39a). "Remove <name>" asks
// first in an inline panel, even when the API would not need confirming; when the API answers ConfirmationRequired,
// the shared confirm step lists the bookings, and confirming resends with their ids. Afterwards the page goes to `done`.

/** What the page's action is sent: an attempt `key` and the booking ids confirmed (none on the first try). */
export interface RemoveRequest {
  intent: "remove";
  key: string;
  confirm: string[];
}

/** What the page's action answers for a RemoveRequest. */
export type RemoveAnswer = RemoveRequest & ({ done: true } | { error: ApiError });

interface RemoveWithConfirmProps {
  /** Named on the buttons: "Remove <name>", "Keep <name>". */
  name: string;
  /** The question in the first panel. */
  question: string;
  /** The confirm step's sentence before the list. */
  intro: string;
  /** One booking as a line. */
  describe: (booking: AffectedBooking) => string;
  /** Who will be told, after the list. */
  note: string;
  /** Where to go once removed, with the message to show there. */
  done: { to: string; message: string };
}

export function RemoveWithConfirm({ name, question, intro, describe, note, done }: RemoveWithConfirmProps) {
  const fetcher = useFetcher<RemoveAnswer>();
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  const [attempt, setAttempt] = useState<string | null>(null);
  const askId = useId();
  const askRef = useRef<HTMLParagraphElement>(null);
  const answer = attempt && fetcher.state === "idle" && fetcher.data?.key === attempt ? fetcher.data : null;
  const error = answer && "error" in answer ? answer.error : null;
  const affected = affectedBookings(error);
  const removed = answer !== null && "done" in answer;

  useEffect(() => {
    if (removed) void navigate(done.to, { state: { message: done.message } });
  }, [removed, done.to, done.message, navigate]);
  useEffect(() => {
    if (asking) askRef.current?.focus();
  }, [asking]);

  function send(confirm: string[], key: string) {
    setAttempt(key);
    const request: RemoveRequest = { intent: "remove", key, confirm };
    void fetcher.submit(request as never, { method: "post", encType: "application/json" });
  }

  function keep() {
    setAsking(false);
    setAttempt(null);
  }

  const busy = fetcher.state !== "idle";
  const keepLabel = `Keep ${name}`;
  if (answer && affected.length > 0) {
    return (
      <ConfirmAffected
        intro={intro}
        bookings={affected}
        describe={describe}
        note={note}
        confirmLabel={`Remove and cancel ${affected.length} ${affected.length === 1 ? "booking" : "bookings"}`}
        cancelLabel={keepLabel}
        changed={listChanged(answer.confirm, affected)}
        busy={busy}
        onConfirm={(ids) => send(ids, answer.key)}
        onCancel={keep}
      />
    );
  }

  if (!asking) {
    return (
      <p className={styles.remove}>
        <button type="button" className={panel.secondary} onClick={() => setAsking(true)}>
          Remove {name}
        </button>
      </p>
    );
  }

  return (
    <section className={panel.warning} aria-labelledby={askId}>
      {error && <ErrorMessage error={error} />}
      <p id={askId} tabIndex={-1} ref={askRef}>
        {question}
      </p>
      <div className={panel.actions}>
        <button type="button" className={panel.primary} disabled={busy} onClick={() => send([], crypto.randomUUID())}>
          {busy ? "Removing…" : `Remove ${name}`}
        </button>
        <button type="button" className={panel.secondary} onClick={keep}>
          {keepLabel}
        </button>
      </div>
    </section>
  );
}
