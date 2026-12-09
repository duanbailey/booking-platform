import type { LoaderFunctionArgs, RouteObject } from "react-router";
import { Link, useLoaderData, useLocation } from "react-router";
import { ownedBusinessId, session } from "@/entities/session";
import { allPages, pageQuery, type Page as ListPage, type Service } from "@/shared/api/pages";
import { formatMinutes } from "@/shared/lib/time";
import { Page } from "@/shared/ui/Page";
import panel from "@/shared/ui/Panel.module.css";
import { Status } from "@/shared/ui/Status";
import styles from "./OwnerServices.module.css";

// T38: story "Owner defines services": the owner's services, each with Edit, and "Add a service".

async function servicesLoader({ request }: LoaderFunctionArgs): Promise<Service[]> {
  const id = await ownedBusinessId();
  return allPages((cursor) =>
    session.authFetch<ListPage<Service>>(`/v1/businesses/${encodeURIComponent(id)}/services${pageQuery(cursor)}`, {
      signal: request.signal,
    }),
  );
}

function ServicesPage() {
  const services = useLoaderData<Service[]>();
  const message = (useLocation().state as { message?: string } | null)?.message;
  return (
    <Page title="Services">
      {message && <Status>{message}</Status>}
      <p>
        <Link to="/business/services/new" className={panel.primary}>
          Add a service
        </Link>
      </p>
      {services.length === 0 ? (
        <p>No services yet. Add one so customers can book.</p>
      ) : (
        <ul className={styles.list}>
          {services.map((s) => (
            <li key={s.id}>
              <h2>{s.name}</h2>
              {s.description && <p>{s.description}</p>}
              <p>Duration: {formatMinutes(s.durationMinutes)}</p>
              <p>
                Buffers: {formatMinutes(s.bufferBeforeMinutes)} before, {formatMinutes(s.bufferAfterMinutes)} after
              </p>
              <p>Price: {s.price}</p>
              <p>
                <Link to={`/business/services/${s.id}`} aria-label={`Edit ${s.name}`}>
                  Edit
                </Link>
              </p>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

export const ownerServicesRoute: RouteObject = {
  path: "/business/services",
  loader: servicesLoader,
  element: <ServicesPage />,
};
