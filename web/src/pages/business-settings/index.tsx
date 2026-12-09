import { useRef, useState, type FormEvent } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs, RouteObject } from "react-router";
import { Link, useFetcher, useLoaderData } from "react-router";
import { ownedBusinessId, session } from "@/entities/session";
import { ApiError } from "@/shared/api/client";
import type { Business } from "@/shared/api/pages";
import { Alert, ErrorMessage } from "@/shared/ui/ErrorMessage";
import { fieldErrors, TextField, useFocusFirstInvalid, wholeNumberOrText } from "@/shared/ui/Field";
import formStyles from "@/shared/ui/Form.module.css";
import { Page } from "@/shared/ui/Page";
import panel from "@/shared/ui/Panel.module.css";
import { Status } from "@/shared/ui/Status";

// T38: story "Owner sets up their business": the name and the R3, R4 and R8 settings (updateBusinessSettings), and
// the shareable link (/b/{businessId}) to copy. Only changed fields are sent, so the others keep their values.

async function settingsLoader({ request }: LoaderFunctionArgs): Promise<Business> {
  const id = await ownedBusinessId();
  return session.authFetch<Business>(`/v1/businesses/${encodeURIComponent(id)}`, { signal: request.signal });
}

type SaveAnswer = { saved: true } | { error: ApiError };

async function saveAction({ request }: ActionFunctionArgs): Promise<SaveAnswer> {
  const id = await ownedBusinessId();
  try {
    await session.authFetch(`/v1/businesses/${encodeURIComponent(id)}/settings`, {
      method: "PATCH",
      body: await request.json(),
      signal: request.signal,
    });
    return { saved: true };
  } catch (error) {
    if (error instanceof ApiError) return { error };
    throw error;
  }
}

/** The numeric settings, their labels and defaults (specs/04-api.openapi.yaml). */
const numbers = [
  { name: "minNoticeMinutes", label: "Minimum notice (minutes)", fallback: 120 },
  { name: "cancellationWindowHours", label: "Cancellation window (hours)", fallback: 24 },
  { name: "maxAdvanceDays", label: "Advance booking window (days)", fallback: 21 },
  { name: "slotStepMinutes", label: "Slot step (minutes)", fallback: 30 },
] as const;

function SettingsPage() {
  const business = useLoaderData<Business>();
  const fetcher = useFetcher<SaveAnswer>();
  const [nothingToSave, setNothingToSave] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const answer = fetcher.state === "idle" ? fetcher.data : undefined;
  useFocusFirstInvalid(form, answer);
  const error = answer && "error" in answer ? answer.error : undefined;
  const fields = fieldErrors(error);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const changes: Record<string, unknown> = {};
    const name = String(data.get("name") ?? "");
    if (name !== business.name) changes.name = name;
    for (const { name: field } of numbers) {
      const value = String(data.get(field) ?? "");
      if (value !== String(business[field])) changes[field] = wholeNumberOrText(value);
    }
    setNothingToSave(Object.keys(changes).length === 0);
    if (Object.keys(changes).length > 0)
      void fetcher.submit(changes as never, { method: "post", encType: "application/json" });
  }

  return (
    <Page title="Business settings">
      <ShareLink businessId={business.id} />
      {nothingToSave && <Status>There are no changes to save.</Status>}
      {!nothingToSave && answer && "saved" in answer && <Status>Your settings have been saved.</Status>}
      {error && error.code !== "ValidationFailed" && <ErrorMessage error={error} />}
      {fields.body && (
        <Alert>
          <p>{fields.body}</p>
        </Alert>
      )}
      <form
        method="post"
        noValidate
        ref={form}
        className={formStyles.form}
        onSubmit={save}
        key={JSON.stringify(business)}
      >
        <TextField
          label="Name"
          name="name"
          autoComplete="organization"
          required
          defaultValue={business.name}
          error={fields.name}
        />
        {numbers.map(({ name, label, fallback }) => (
          <TextField
            key={name}
            label={label}
            name={name}
            type="number"
            autoComplete="off"
            required
            defaultValue={String(business[name])}
            hint={`Default: ${fallback}`}
            error={fields[name]}
          />
        ))}
        <button type="submit" disabled={fetcher.state !== "idle"}>
          {fetcher.state !== "idle" ? "Saving…" : "Save"}
        </button>
      </form>
    </Page>
  );
}

/** The business's link to send customers, with Copy (specs/09-ui.md "Business settings"). */
function ShareLink({ businessId }: { businessId: string }) {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const address = `${window.location.origin}/b/${businessId}`;
  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  }
  return (
    <section>
      <p>Send this link to customers so they can book.</p>
      <div className={formStyles.form}>
        <label htmlFor="share-link">Your business link</label>{" "}
        <input id="share-link" readOnly value={address} onFocus={(e) => e.currentTarget.select()} />{" "}
        <button type="button" className={panel.secondary} onClick={copy}>
          Copy link
        </button>
      </div>
      <p aria-live="polite">
        {copied === "yes" && "Link copied."}
        {copied === "no" && "Couldn't copy the link. Select it and copy it yourself."}
      </p>
      <p>
        <Link to={`/b/${businessId}`}>Open your business page</Link>
      </p>
    </section>
  );
}

export const businessSettingsRoute: RouteObject = {
  path: "/business",
  loader: settingsLoader,
  action: saveAction,
  element: <SettingsPage />,
};
