import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs, RouteObject } from "react-router";
import { Link, useFetcher, useLoaderData, useNavigate } from "react-router";
import { ownedBusinessId, session } from "@/entities/session";
import { ApiError } from "@/shared/api/client";
import type { Service } from "@/shared/api/pages";
import { Alert, ErrorMessage } from "@/shared/ui/ErrorMessage";
import { fieldErrors, TextAreaField, TextField, useFocusFirstInvalid, wholeNumberOrText } from "@/shared/ui/Field";
import formStyles from "@/shared/ui/Form.module.css";
import { Page } from "@/shared/ui/Page";

// T38: story "Owner defines services" (createService, updateService): add a service, or edit one sending only the
// changed fields (a cleared description is null). Duration and buffer changes apply to new bookings only (ADR 0004).

async function serviceLoader({ params, request }: LoaderFunctionArgs): Promise<Service | null> {
  await ownedBusinessId();
  if (!params.serviceId) return null;
  return session.authFetch<Service>(`/v1/services/${encodeURIComponent(params.serviceId)}`, { signal: request.signal });
}

type SaveAnswer = { saved: Service; created: boolean } | { error: ApiError };

async function saveAction({ params, request }: ActionFunctionArgs): Promise<SaveAnswer> {
  const businessId = await ownedBusinessId();
  const body = await request.json();
  try {
    if (params.serviceId) {
      const saved = await session.authFetch<Service>(`/v1/services/${encodeURIComponent(params.serviceId)}`, {
        method: "PATCH", body, signal: request.signal,
      });
      return { saved, created: false };
    }
    const saved = await session.authFetch<Service>(`/v1/businesses/${encodeURIComponent(businessId)}/services`, {
      method: "POST", body, signal: request.signal,
    });
    return { saved, created: true };
  } catch (error) {
    if (error instanceof ApiError) return { error };
    throw error;
  }
}

const numberFields = [
  { name: "durationMinutes", label: "Duration (minutes)" },
  { name: "bufferBeforeMinutes", label: "Buffer before (minutes)" },
  { name: "bufferAfterMinutes", label: "Buffer after (minutes)" },
] as const;

/** The body to send: every field for a new service, only the changed ones for an existing one. */
function bodyFrom(data: FormData, service: Service | null): Record<string, unknown> {
  const text = (name: string) => String(data.get(name) ?? "");
  const body: Record<string, unknown> = {};
  const set = (name: string, value: unknown, original: unknown) => {
    if (!service || value !== original) body[name] = value;
  };
  set("name", text("name"), service?.name);
  const description = text("description");
  if (!service) {
    if (description !== "") body.description = description;
  } else if (description !== (service.description ?? "")) {
    body.description = description === "" ? null : description;
  }
  for (const { name } of numberFields) {
    const value = text(name);
    if (!service || value !== String(service[name])) body[name] = wholeNumberOrText(value);
  }
  set("price", text("price"), service?.price);
  return body;
}

function ServiceFormPage() {
  const service = useLoaderData<Service | null>();
  const fetcher = useFetcher<SaveAnswer>();
  const navigate = useNavigate();
  const [nothingToSave, setNothingToSave] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const answer = fetcher.state === "idle" ? fetcher.data : undefined;
  useFocusFirstInvalid(form, answer);
  const saved = answer && "saved" in answer ? answer : null;
  useEffect(() => {
    if (!saved) return;
    const message = saved.created
      ? `${saved.saved.name} has been added. Customers can book it once staff are assigned to it.`
      : `Your changes to ${saved.saved.name} have been saved.`;
    void navigate("/business/services", { state: { message } });
  }, [saved, navigate]);
  const error = answer && "error" in answer ? answer.error : undefined;
  const fields = fieldErrors(error);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = bodyFrom(new FormData(event.currentTarget), service);
    const empty = Object.keys(body).length === 0;
    setNothingToSave(empty);
    if (!empty) void fetcher.submit(body as never, { method: "post", encType: "application/json" });
  }

  const busy = fetcher.state !== "idle";
  return (
    <Page title={service ? `Edit ${service.name}` : "Add a service"}>
      <p><Link to="/business/services">All services</Link></p>
      {nothingToSave && <p role="status">There are no changes to save.</p>}
      {error && error.code !== "ValidationFailed" && <ErrorMessage error={error} />}
      {fields.body && <Alert><p>{fields.body}</p></Alert>}
      <form method="post" noValidate ref={form} className={formStyles.form} onSubmit={save}>
        <TextField label="Name" name="name" autoComplete="off" required defaultValue={service?.name} error={fields.name} />
        <TextAreaField label="Description" name="description" defaultValue={service?.description ?? ""} error={fields.description} />
        {service && <p>Changes to duration or buffers apply to new bookings only.</p>}
        {numberFields.map(({ name, label }) => (
          <TextField key={name} label={label} name={name} type="number" autoComplete="off" required
            defaultValue={service ? String(service[name]) : name === "durationMinutes" ? "" : "0"} error={fields[name]} />
        ))}
        <TextField label="Price" name="price" autoComplete="off" inputMode="decimal" required defaultValue={service?.price}
          hint="For example 45.00" error={fields.price} />
        <button type="submit" disabled={busy}>
          {busy ? "Saving…" : service ? "Save" : "Add service"}
        </button>
      </form>
    </Page>
  );
}

export const newServiceRoute: RouteObject = {
  path: "/business/services/new", loader: serviceLoader, action: saveAction, element: <ServiceFormPage />,
};

export const editServiceRoute: RouteObject = {
  path: "/business/services/:serviceId", loader: serviceLoader, action: saveAction, element: <ServiceFormPage />,
};
