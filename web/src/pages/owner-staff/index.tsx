import { useEffect, useRef, type FormEvent } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs, RouteObject } from "react-router";
import { Link, useFetcher, useLoaderData, useLocation, useNavigate } from "react-router";
import { ownedBusinessId, session } from "@/entities/session";
import { ApiError } from "@/shared/api/client";
import { allPages, pageQuery, type Business, type Page as ListPage, type Staff } from "@/shared/api/pages";
import { Alert, ErrorMessage } from "@/shared/ui/ErrorMessage";
import { fieldErrors, TextField, useFocusFirstInvalid } from "@/shared/ui/Field";
import formStyles from "@/shared/ui/Form.module.css";
import { Page } from "@/shared/ui/Page";
import { Status } from "@/shared/ui/Status";
import styles from "./OwnerStaff.module.css";

// T39: stories "Owner adds staff" and "Owner removes staff": the business's active staff (listStaff), each linking to
// their page, and the add form (addStaff). After adding, the new member's page opens to choose their services.
// Wording in specs/09-ui.md "Staff".

interface StaffListData {
  business: Business;
  staff: Staff[];
}

async function staffListLoader({ request }: LoaderFunctionArgs): Promise<StaffListData> {
  const id = await ownedBusinessId();
  const signal = request.signal;
  const [business, staff] = await Promise.all([
    session.authFetch<Business>(`/v1/businesses/${encodeURIComponent(id)}`, { signal }),
    allPages((cursor) =>
      session.authFetch<ListPage<Staff>>(`/v1/businesses/${encodeURIComponent(id)}/staff${pageQuery(cursor)}`, {
        signal,
      }),
    ),
  ]);
  return { business, staff };
}

type AddAnswer = { added: Staff } | { error: ApiError };

async function addAction({ request }: ActionFunctionArgs): Promise<AddAnswer> {
  const id = await ownedBusinessId();
  const body = await request.json();
  try {
    const added = await session.authFetch<Staff>(`/v1/businesses/${encodeURIComponent(id)}/staff`, {
      method: "POST",
      body,
      signal: request.signal,
    });
    return { added };
  } catch (error) {
    if (error instanceof ApiError) return { error };
    throw error;
  }
}

function StaffListPage() {
  const { business, staff } = useLoaderData<StaffListData>();
  const message = (useLocation().state as { message?: string } | null)?.message;
  return (
    <Page title="Staff">
      {message && <Status>{message}</Status>}
      {staff.length === 0 ? (
        <p>No staff yet. Add someone, or yourself, so customers can book.</p>
      ) : (
        <ul className={styles.list} aria-label="Staff members">
          {staff.map((s) => (
            <li key={s.staffId}>
              <Link to={`/business/staff/${s.staffId}`}>{s.name}</Link>
            </li>
          ))}
        </ul>
      )}
      <AddStaff business={business} />
    </Page>
  );
}

function AddStaff({ business }: { business: Business }) {
  const fetcher = useFetcher<AddAnswer>();
  const navigate = useNavigate();
  const form = useRef<HTMLFormElement>(null);
  const answer = fetcher.state === "idle" ? fetcher.data : undefined;
  useFocusFirstInvalid(form, answer);
  const added = answer && "added" in answer ? answer.added : null;
  useEffect(() => {
    if (!added) return;
    // The name the API answers: an existing account keeps its own (specs/09-ui.md "Staff").
    void navigate(`/business/staff/${added.staffId}`, {
      state: { message: `${added.name} has been added. Choose the services they perform.` },
    });
  }, [added, navigate]);
  const error = answer && "error" in answer ? answer.error : undefined;
  const fields =
    error?.code === "AlreadyStaff"
      ? { email: `That person is already staff in ${business.name}.` }
      : fieldErrors(error);
  const shownByField = error?.code === "ValidationFailed" || error?.code === "AlreadyStaff";

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const body = { name: String(data.get("name") ?? ""), email: String(data.get("email") ?? "") };
    void fetcher.submit(body, { method: "post", encType: "application/json" });
  }

  const busy = fetcher.state !== "idle";
  return (
    <section aria-labelledby="add-staff-heading">
      <h2 id="add-staff-heading">Add a staff member</h2>
      <p>Adding someone you removed before brings back their services and hours.</p>
      {error && !shownByField && <ErrorMessage error={error} />}
      {fields.body && (
        <Alert>
          <p>{fields.body}</p>
        </Alert>
      )}
      <form method="post" noValidate ref={form} className={formStyles.form} onSubmit={add}>
        <TextField
          label="Name"
          name="name"
          autoComplete="off"
          required
          error={fields.name}
          hint="If they already have an account, their own name is kept."
        />
        <TextField label="Email" name="email" type="email" autoComplete="off" required error={fields.email} />
        <button type="submit" disabled={busy}>
          {busy ? "Adding…" : "Add"}
        </button>
      </form>
    </section>
  );
}

export const ownerStaffRoute: RouteObject = {
  path: "/business/staff",
  loader: staffListLoader,
  action: addAction,
  element: <StaffListPage />,
};
