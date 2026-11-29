import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs, RouteObject } from "react-router";
import { Link, useFetcher, useLoaderData, useLocation, useNavigate } from "react-router";
import { ownedBusinessId, session } from "@/entities/session";
import { affectedBookings, ConfirmAffected, listChanged } from "@/features/confirm-affected";
import { ApiError } from "@/shared/api/client";
import { allPages, pageQuery, type Business, type Page as ListPage, type Service, type StaffDetails } from "@/shared/api/pages";
import { formatRange } from "@/shared/lib/time";
import { Alert, ErrorMessage } from "@/shared/ui/ErrorMessage";
import { fieldErrors } from "@/shared/ui/Field";
import { Page } from "@/shared/ui/Page";
import panel from "@/shared/ui/Panel.module.css";
import styles from "./StaffMember.module.css";

// T39: a staff member as the owner sees them (getStaff): their email, the invite while it is pending (resendInvite),
// the services they perform (story "Owner assigns staff to services", setStaffServices) and removal (story "Owner
// removes staff", removeStaff): asked first, then the shared R6 confirm step when the API lists bookings that have
// not started (they are cancelled with reason StaffRemoved). Wording in specs/09-ui.md "Staff".

interface MemberData {
  member: StaffDetails;
  business: Business;
  services: Service[];
}

async function memberLoader({ params, request }: LoaderFunctionArgs): Promise<MemberData> {
  const id = await ownedBusinessId();
  const signal = request.signal;
  const [member, business, services] = await Promise.all([
    session.authFetch<StaffDetails>(`/v1/staff/${encodeURIComponent(params.staffId!)}`, { signal }),
    session.authFetch<Business>(`/v1/businesses/${encodeURIComponent(id)}`, { signal }),
    allPages((cursor) => session.authFetch<ListPage<Service>>(`/v1/businesses/${encodeURIComponent(id)}/services${pageQuery(cursor)}`, { signal })),
  ]);
  return { member, business, services };
}

type MemberRequest =
  | { intent: "resend"; key: string; userId: string }
  | { intent: "services"; key: string; serviceIds: string[] }
  | { intent: "remove"; key: string; confirm: string[] };

type MemberAnswer = MemberRequest & ({ done: true } | { error: ApiError });

async function memberAction({ params, request }: ActionFunctionArgs): Promise<MemberAnswer> {
  await ownedBusinessId();
  const sent = (await request.json()) as MemberRequest;
  const staffPath = `/v1/staff/${encodeURIComponent(params.staffId!)}` as const;
  const signal = request.signal;
  try {
    if (sent.intent === "resend") {
      await session.authFetch(`/v1/users/${encodeURIComponent(sent.userId)}/resend-invite`, { method: "POST", signal });
    } else if (sent.intent === "services") {
      await session.authFetch(`${staffPath}/services`, { method: "PUT", body: { serviceIds: sent.serviceIds }, signal });
    } else {
      await session.authFetch(`${staffPath}/remove`, {
        method: "POST", body: sent.confirm.length > 0 ? { confirm: { affectedBookingIds: sent.confirm } } : undefined, signal,
      });
    }
    return { ...sent, done: true };
  } catch (error) {
    if (error instanceof ApiError) return { ...sent, error };
    throw error;
  }
}

/** The fetcher's answer to the attempt `key`, once it has arrived. */
function useAnswer(fetcher: ReturnType<typeof useFetcher<MemberAnswer>>, key: string | null) {
  return key && fetcher.state === "idle" && fetcher.data?.key === key ? fetcher.data : null;
}

function MemberPage() {
  const { member, business, services } = useLoaderData<MemberData>();
  const message = (useLocation().state as { message?: string } | null)?.message;
  const removed = member.removedAt !== null;
  return (
    <Page title={member.name}>
      <p><Link to="/business/staff">All staff</Link></p>
      {message && <p role="status">{message}</p>}
      <p>Email: {member.email}</p>
      {removed && <p>{member.name} was removed from {business.name}. To bring them back, add them again with their email.</p>}
      <Sections key={member.staffId} member={member} business={business} services={services} />
    </Page>
  );
}

/**
 * Keyed by the staff member, so another member's page starts afresh, while a reload after an action (the loader runs
 * again, e.g. with the new services or the invite no longer pending) keeps each section and its message.
 */
function Sections({ member, business, services }: MemberData) {
  const removed = member.removedAt !== null;
  return (
    <>
      {!removed && <Invite member={member} />}
      <Services member={member} services={services} />
      {!removed && <Remove member={member} business={business} />}
    </>
  );
}

function Invite({ member }: { member: StaffDetails }) {
  const fetcher = useFetcher<MemberAnswer>();
  const [attempt, setAttempt] = useState<string | null>(null);
  const answer = useAnswer(fetcher, attempt);
  const error = answer && "error" in answer ? answer.error : null;

  if (error?.code === "InviteNotPending") return <p role="status">{member.name} has already set their password.</p>;
  if (!member.invitePending) return null;

  function resend() {
    const key = crypto.randomUUID();
    setAttempt(key);
    void fetcher.submit({ intent: "resend", key, userId: member.userId }, { method: "post", encType: "application/json" });
  }

  const busy = fetcher.state !== "idle";
  return (
    <>
      <p>{member.name} hasn't set a password yet.</p>
      {answer && "done" in answer && <p role="status">A new invite has been sent to {member.email}.</p>}
      {error && <ErrorMessage error={error} />}
      <p>
        <button type="button" className={panel.secondary} disabled={busy} onClick={resend}>
          {busy ? "Sending…" : "Resend invite"}
        </button>
      </p>
    </>
  );
}

function Services({ member, services }: { member: StaffDetails; services: Service[] }) {
  const fetcher = useFetcher<MemberAnswer>();
  const [attempt, setAttempt] = useState<string | null>(null);
  const [nothingToSave, setNothingToSave] = useState(false);
  const answer = useAnswer(fetcher, attempt);
  const error = answer && "error" in answer ? answer.error : null;
  const fieldError = fieldErrors(error).serviceIds;

  if (services.length === 0) {
    return (
      <section aria-labelledby="services-heading">
        <h2 id="services-heading">Services</h2>
        <p>Add a service first. <Link to="/business/services/new">Add a service</Link></p>
      </section>
    );
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const serviceIds = new FormData(event.currentTarget).getAll("serviceId").map(String);
    const before = new Set(member.serviceIds);
    const empty = serviceIds.length === before.size && serviceIds.every((id) => before.has(id));
    setNothingToSave(empty);
    if (empty) {
      setAttempt(null);
      return;
    }
    const key = crypto.randomUUID();
    setAttempt(key);
    void fetcher.submit({ intent: "services", key, serviceIds }, { method: "post", encType: "application/json" });
  }

  const busy = fetcher.state !== "idle";
  return (
    <form method="post" noValidate onSubmit={save} className={styles.services}>
      <fieldset>
        <legend><h2>Services</h2></legend>
        {services.map((s) => (
          <label key={s.id} className={styles.check}>
            <input type="checkbox" name="serviceId" value={s.id} defaultChecked={member.serviceIds.includes(s.id)} />
            {s.name}
          </label>
        ))}
      </fieldset>
      {nothingToSave && <p role="status">There are no changes to save.</p>}
      {answer && "done" in answer && <p role="status">{member.name}'s services have been saved.</p>}
      {fieldError && <Alert><p>{fieldError}</p></Alert>}
      {error && !fieldError && <ErrorMessage error={error} />}
      <button type="submit" disabled={busy}>{busy ? "Saving…" : "Save services"}</button>
    </form>
  );
}

function Remove({ member, business }: { member: StaffDetails; business: Business }) {
  const fetcher = useFetcher<MemberAnswer>();
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  const [attempt, setAttempt] = useState<string | null>(null);
  const askRef = useRef<HTMLParagraphElement>(null);
  const answer = useAnswer(fetcher, attempt);
  const error = answer && "error" in answer ? answer.error : null;
  const affected = affectedBookings(error);
  const done = answer && "done" in answer;

  useEffect(() => {
    if (done) void navigate("/business/staff", { state: { message: `${member.name} has been removed.` } });
  }, [done, member.name, navigate]);
  useEffect(() => {
    if (asking) askRef.current?.focus();
  }, [asking]);

  function send(confirm: string[], key: string) {
    setAttempt(key);
    void fetcher.submit({ intent: "remove", key, confirm }, { method: "post", encType: "application/json" });
  }

  function keep() {
    setAsking(false);
    setAttempt(null);
  }

  const busy = fetcher.state !== "idle";
  const keepLabel = `Keep ${member.name}`;
  if (answer && affected.length > 0) {
    const sent = answer.intent === "remove" ? answer.confirm : [];
    return (
      <ConfirmAffected
        intro={`Removing ${member.name} cancels these bookings, which have not started:`}
        bookings={affected}
        describe={(b) => formatRange(b.startUtc, b.endUtc, business.timeZone)}
        note="Their customers will be told."
        confirmLabel={`Remove and cancel ${affected.length} ${affected.length === 1 ? "booking" : "bookings"}`}
        cancelLabel={keepLabel}
        changed={listChanged(sent, affected)}
        busy={busy}
        onConfirm={(ids) => send(ids, answer.key)}
        onCancel={keep}
      />
    );
  }

  if (!asking) {
    return (
      <p className={styles.remove}>
        <button type="button" className={panel.secondary} onClick={() => setAsking(true)}>Remove {member.name}</button>
      </p>
    );
  }

  return (
    <section className={panel.warning} aria-labelledby="remove-ask">
      {error && <ErrorMessage error={error} />}
      <p id="remove-ask" tabIndex={-1} ref={askRef}>
        Remove {member.name} from {business.name}? They will no longer be offered for bookings. You can add them again
        later with the same email.
      </p>
      <div className={panel.actions}>
        <button type="button" className={panel.primary} disabled={busy} onClick={() => send([], crypto.randomUUID())}>
          {busy ? "Removing…" : `Remove ${member.name}`}
        </button>
        <button type="button" className={panel.secondary} onClick={keep}>{keepLabel}</button>
      </div>
    </section>
  );
}

export const staffMemberRoute: RouteObject = {
  path: "/business/staff/:staffId", loader: memberLoader, action: memberAction, element: <MemberPage />,
};
