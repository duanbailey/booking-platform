import { useMemo, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs, RouteObject } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { ownedBusinessId, session, useSession } from "@/entities/session";
import { affectedBookings, ConfirmAffected, listChanged } from "@/features/confirm-affected";
import { ApiError } from "@/shared/api/client";
import type { components } from "@/shared/api/schema";
import { allPages, pageQuery, type Business, type Page as ListPage, type Staff } from "@/shared/api/pages";
import { formatInstant, formatRange } from "@/shared/lib/time";
import { timeZoneOptions } from "@/shared/lib/timeZones";
import { ErrorMessage } from "@/shared/ui/ErrorMessage";
import { fieldErrors } from "@/shared/ui/Field";
import fieldStyles from "@/shared/ui/Field.module.css";
import { Page } from "@/shared/ui/Page";
import panel from "@/shared/ui/Panel.module.css";
import { Status } from "@/shared/ui/Status";

// T38: story "Owner changes the business's time zone" (R2, R6): change it, confirming the bookings it would cancel
// (the shared R6 confirm step), and list past changes. Wording in specs/09-ui.md "Time zone".

type TimeZoneChange = components["schemas"]["TimeZoneChange"];

interface TimeZoneData {
  business: Business;
  staffNames: Record<string, string>;
  history: ListPage<TimeZoneChange>;
}

const historyPath = (id: string) => `/v1/businesses/${encodeURIComponent(id)}/time-zone-changes?limit=50` as const;

async function timeZoneLoader({ request }: LoaderFunctionArgs): Promise<TimeZoneData> {
  const id = await ownedBusinessId();
  const signal = request.signal;
  const [business, staff, history] = await Promise.all([
    session.authFetch<Business>(`/v1/businesses/${encodeURIComponent(id)}`, { signal }),
    allPages((cursor) =>
      session.authFetch<ListPage<Staff>>(`/v1/businesses/${encodeURIComponent(id)}/staff${pageQuery(cursor)}`, {
        signal,
      }),
    ),
    session.authFetch<ListPage<TimeZoneChange>>(historyPath(id), { signal }),
  ]);
  return { business, staffNames: Object.fromEntries(staff.map((s) => [s.staffId, s.name])), history };
}

interface ChangeRequest {
  key: string;
  timeZone: string;
  /** The booking ids confirmed, or none on the first try. */
  confirm: string[];
}

type ChangeAnswer = ChangeRequest & ({ changed: Business } | { error: ApiError });

async function changeAction({ request }: ActionFunctionArgs): Promise<ChangeAnswer> {
  const id = await ownedBusinessId();
  const sent = (await request.json()) as ChangeRequest;
  try {
    const changed = await session.authFetch<Business>(`/v1/businesses/${encodeURIComponent(id)}/time-zone-change`, {
      method: "POST",
      body: {
        timeZone: sent.timeZone,
        ...(sent.confirm.length > 0 ? { confirm: { affectedBookingIds: sent.confirm } } : {}),
      },
      signal: request.signal,
    });
    return { ...sent, changed };
  } catch (error) {
    if (error instanceof ApiError) return { ...sent, error };
    throw error;
  }
}

function TimeZonePage() {
  const { business, staffNames, history } = useLoaderData<TimeZoneData>();
  const fetcher = useFetcher<ChangeAnswer>();
  const zones = useMemo(() => timeZoneOptions(business.timeZone), [business.timeZone]);
  const [zone, setZone] = useState(business.timeZone);
  const [attempt, setAttempt] = useState<string | null>(null);
  const [already, setAlready] = useState(false);

  const answer = attempt && fetcher.state === "idle" && fetcher.data?.key === attempt ? fetcher.data : null;
  const error = answer && "error" in answer ? answer.error : null;
  const affected = affectedBookings(error);

  function send(timeZone: string, confirm: string[], key: string) {
    void fetcher.submit({ key, timeZone, confirm } as never, { method: "post", encType: "application/json" });
  }

  function change() {
    setAlready(zone === business.timeZone);
    if (zone === business.timeZone) {
      setAttempt(null);
      return;
    }
    const key = crypto.randomUUID();
    setAttempt(key);
    send(zone, [], key);
  }

  return (
    <Page title="Time zone">
      <p>Current time zone: {business.timeZone}</p>
      {already && <Status>That is already the business's time zone.</Status>}
      {answer && "changed" in answer && (
        <Status>
          The time zone is now {answer.changed.timeZone}. Customers whose bookings now fall at a different local time
          have been told.
        </Status>
      )}
      {error && affected.length === 0 && error.code !== "ValidationFailed" && <ErrorMessage error={error} />}
      <div className={fieldStyles.field}>
        <label htmlFor="new-zone">New time zone</label>
        <select
          id="new-zone"
          value={zone}
          onChange={(e) => setZone(e.target.value)}
          aria-invalid={fieldErrors(error).timeZone ? true : undefined}
          aria-describedby={fieldErrors(error).timeZone ? "new-zone-error" : undefined}
        >
          {zones.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </select>
        {fieldErrors(error).timeZone && (
          <p id="new-zone-error" className={fieldStyles.error}>
            {fieldErrors(error).timeZone}
          </p>
        )}
      </div>
      {answer && affected.length > 0 ? (
        <ConfirmAffected
          intro={`Changing the time zone to ${answer.timeZone} cancels these bookings, which would fall outside availability:`}
          bookings={affected}
          describe={(b) =>
            `${formatRange(b.startUtc, b.endUtc, business.timeZone)} (${formatRange(b.startUtc, b.endUtc, answer.timeZone)}) ` +
            `with ${staffNames[b.staffId] ?? "a staff member"}`
          }
          note="Their customers and staff will be told."
          confirmLabel={`Change and cancel ${affected.length} ${affected.length === 1 ? "booking" : "bookings"}`}
          cancelLabel="Keep the current time zone"
          changed={listChanged(answer.confirm, affected)}
          busy={fetcher.state !== "idle"}
          onConfirm={(ids) => send(answer.timeZone, ids, answer.key)}
          onCancel={() => setAttempt(null)}
        />
      ) : (
        <button type="button" className={panel.primary} disabled={fetcher.state !== "idle"} onClick={change}>
          {fetcher.state !== "idle" ? "Changing…" : "Change time zone"}
        </button>
      )}
      <History key={history.items[0]?.id ?? "none"} business={business} first={history} />
    </Page>
  );
}

/** Past changes, newest first, with Show more (listTimeZoneChanges). */
function History({ business, first }: { business: Business; first: ListPage<TimeZoneChange> }) {
  const me = useSession().user?.id;
  const [more, setMore] = useState<ListPage<TimeZoneChange> | null>(null);
  const [error, setError] = useState<unknown>(null);
  const items = [...first.items, ...(more?.items ?? [])];
  const next = more ? more.nextCursor : first.nextCursor;

  async function showMore() {
    if (next === null) return;
    setError(null);
    try {
      const page = await session.authFetch<ListPage<TimeZoneChange>>(
        `${historyPath(business.id)}&cursor=${encodeURIComponent(next)}` as `/v1/${string}`,
      );
      setMore({ items: [...(more?.items ?? []), ...page.items], nextCursor: page.nextCursor });
    } catch (e) {
      setError(e);
    }
  }

  return (
    <section aria-labelledby="history-heading">
      <h2 id="history-heading">Past changes</h2>
      {items.length === 0 ? (
        <p>No changes yet.</p>
      ) : (
        <ul>
          {items.map((c) => (
            <li key={c.id}>
              {formatInstant(c.changedAt, business.timeZone)}: {c.oldTimeZone} to {c.newTimeZone}
              {c.changedBy === me && ", by you"}
            </li>
          ))}
        </ul>
      )}
      {error !== null && <ErrorMessage error={error} />}
      {next !== null && (
        <button type="button" className={panel.secondary} onClick={showMore}>
          Show more
        </button>
      )}
    </section>
  );
}

export const timeZoneRoute: RouteObject = {
  path: "/business/time-zone",
  loader: timeZoneLoader,
  action: changeAction,
  element: <TimeZonePage />,
};
