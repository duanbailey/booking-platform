import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs, RouteObject } from "react-router";
import { Link, useFetcher, useLoaderData, useLocation, useNavigate } from "react-router";
import { notFoundError, session } from "@/entities/session";
import { ApiError } from "@/shared/api/client";
import type { Business, Page as ListPage } from "@/shared/api/pages";
import type { components } from "@/shared/api/schema";
import { browserTimeZone, timeZoneOptions } from "@/shared/lib/timeZones";
import { Alert, ErrorMessage } from "@/shared/ui/ErrorMessage";
import { fieldErrors, SelectField, TextField, useFocusFirstInvalid } from "@/shared/ui/Field";
import formStyles from "@/shared/ui/Form.module.css";
import { Page } from "@/shared/ui/Page";
import panel from "@/shared/ui/Panel.module.css";
import { Status } from "@/shared/ui/Status";
import styles from "./AdminOwners.module.css";

// T42: the admin's screens (an admin can create owners and resend an owner's invite, and nothing else; specs/07-nfr.md).
// Story "Admin creates an owner and their business": the add form (createOwner). The owners list (listOwners, added
// for T42 on 2026-11-30, because resendInvite needs the owner's user id) resends a pending owner's invite.
// Anyone who isn't an admin gets the not-found page. Wording in specs/09-ui.md "Admin".

type OwnerSummary = components["schemas"]["OwnerSummary"];

const LIST_PATH = "/v1/admin/owners?limit=50";

async function requireAdmin(): Promise<void> {
  await session.start();
  if (!session.getState().user?.isAdmin) throw notFoundError("Not an admin.");
}

async function ownersLoader({ request }: LoaderFunctionArgs): Promise<ListPage<OwnerSummary>> {
  await requireAdmin();
  return session.authFetch<ListPage<OwnerSummary>>(LIST_PATH, { signal: request.signal });
}

function OwnersPage() {
  const first = useLoaderData<ListPage<OwnerSummary>>();
  const message = (useLocation().state as { message?: string } | null)?.message;
  const [more, setMore] = useState<ListPage<OwnerSummary> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const owners = [...first.items, ...(more?.items ?? [])];
  const next = more ? more.nextCursor : first.nextCursor;

  async function showMore() {
    if (next === null) return;
    setError(null);
    setLoading(true);
    try {
      const page = await session.authFetch<ListPage<OwnerSummary>>(
        `${LIST_PATH}&cursor=${encodeURIComponent(next)}` as `/v1/${string}`,
      );
      setMore({ items: [...(more?.items ?? []), ...page.items], nextCursor: page.nextCursor });
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }

  return (
    <Page title="Owners">
      {message && <Status>{message}</Status>}
      <p>
        <Link to="/admin/owners/new">Add an owner</Link>
      </p>
      {owners.length === 0 ? (
        <p>No owners yet.</p>
      ) : (
        <ul className={styles.list} aria-label="Businesses and owners">
          {owners.map((o) => (
            <OwnerItem key={o.businessId} owner={o} />
          ))}
        </ul>
      )}
      {error !== null && <ErrorMessage error={error} />}
      {next !== null && (
        <button type="button" className={panel.secondary} disabled={loading} onClick={showMore}>
          {loading ? "Loading…" : "Show more"}
        </button>
      )}
    </Page>
  );
}

/** A business and its owner, with Resend invite while the owner has no password (as the staff member page, T39). */
function OwnerItem({ owner }: { owner: OwnerSummary }) {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "notPending">("idle");
  const [error, setError] = useState<unknown>(null);

  async function resend() {
    setError(null);
    setState("sending");
    try {
      await session.authFetch(`/v1/users/${encodeURIComponent(owner.ownerUserId)}/resend-invite`, { method: "POST" });
      setState("sent");
    } catch (e) {
      if (e instanceof ApiError && e.code === "InviteNotPending") {
        setState("notPending");
        return;
      }
      setError(e);
      setState("idle");
    }
  }

  return (
    <li>
      <p>
        {owner.businessName}, owned by {owner.ownerName} ({owner.ownerEmail})
      </p>
      {state === "notPending" && <Status>{owner.ownerName} has already set their password.</Status>}
      {owner.invitePending && state !== "notPending" && (
        <>
          <p>{owner.ownerName} hasn't set a password yet.</p>
          {state === "sent" && <Status>A new invite has been sent to {owner.ownerEmail}.</Status>}
          {error !== null && <ErrorMessage error={error} />}
          <p>
            <button
              type="button"
              className={panel.secondary}
              disabled={state === "sending"}
              onClick={resend}
              aria-label={`Resend invite to ${owner.ownerEmail}`}
            >
              {state === "sending" ? "Sending…" : "Resend invite"}
            </button>
          </p>
        </>
      )}
    </li>
  );
}

type CreateAnswer = { created: Business; email: string } | { error: ApiError };

async function newOwnerLoader(): Promise<null> {
  await requireAdmin();
  return null;
}

async function createAction({ request }: ActionFunctionArgs): Promise<CreateAnswer> {
  await requireAdmin();
  const body = (await request.json()) as { ownerEmail: string };
  try {
    const created = await session.authFetch<Business>("/v1/admin/owners", {
      method: "POST",
      body,
      signal: request.signal,
    });
    return { created, email: body.ownerEmail.trim() };
  } catch (error) {
    if (error instanceof ApiError) return { error };
    throw error;
  }
}

function NewOwnerPage() {
  const fetcher = useFetcher<CreateAnswer>();
  const navigate = useNavigate();
  const form = useRef<HTMLFormElement>(null);
  const zones = useMemo(() => timeZoneOptions(), []);
  const answer = fetcher.state === "idle" ? fetcher.data : undefined;
  useFocusFirstInvalid(form, answer);
  const created = answer && "created" in answer ? answer : null;
  useEffect(() => {
    if (!created) return;
    void navigate("/admin/owners", {
      state: { message: `${created.created.name} has been created. ${created.email} has been emailed.` },
    });
  }, [created, navigate]);
  const error = answer && "error" in answer ? answer.error : undefined;
  const fields =
    error?.code === "AlreadyOwner" ? { ownerEmail: "That account already owns a business." } : fieldErrors(error);
  const shownByField = error?.code === "ValidationFailed" || error?.code === "AlreadyOwner";

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "");
    const body = {
      ownerName: text("ownerName"),
      ownerEmail: text("ownerEmail"),
      businessName: text("businessName"),
      businessTimeZone: text("businessTimeZone"),
    };
    void fetcher.submit(body, { method: "post", encType: "application/json" });
  }

  const busy = fetcher.state !== "idle";
  return (
    <Page title="Add an owner">
      <p>
        <Link to="/admin/owners">Owners</Link>
      </p>
      {error && !shownByField && <ErrorMessage error={error} />}
      {fields.body && (
        <Alert>
          <p>{fields.body}</p>
        </Alert>
      )}
      <form method="post" noValidate ref={form} className={formStyles.form} onSubmit={create}>
        <TextField
          label="Owner name"
          name="ownerName"
          autoComplete="off"
          required
          error={fields.ownerName}
          hint="If they already have an account, their own name is kept."
        />
        <TextField
          label="Owner email"
          name="ownerEmail"
          type="email"
          autoComplete="off"
          required
          error={fields.ownerEmail}
        />
        {/* A retry after a lost response gets AlreadyOwner too, although the first attempt created it (gap review 2026-11-30). */}
        {error?.code === "AlreadyOwner" && (
          <p>
            If you just created it, it's in the <Link to="/admin/owners">owners list</Link>.
          </p>
        )}
        <TextField label="Business name" name="businessName" autoComplete="off" required error={fields.businessName} />
        <SelectField
          label="Time zone"
          name="businessTimeZone"
          options={zones}
          defaultValue={browserTimeZone()}
          required
          error={fields.businessTimeZone}
        />
        <button type="submit" disabled={busy}>
          {busy ? "Creating…" : "Create"}
        </button>
      </form>
    </Page>
  );
}

export const adminOwnersRoute: RouteObject = { path: "/admin/owners", loader: ownersLoader, element: <OwnersPage /> };

export const newOwnerRoute: RouteObject = {
  path: "/admin/owners/new",
  loader: newOwnerLoader,
  action: createAction,
  element: <NewOwnerPage />,
};
