import type { ReactNode } from "react";
import type { LoaderFunctionArgs, RouteObject } from "react-router";
import { Link, useLoaderData } from "react-router";
import { rolesOf, session, useSession, type Me, type Roles } from "@/entities/session";
import { allPages, pageQuery, type Booking, type Business, type Page as ListPage } from "@/shared/api/pages";
import { Page } from "@/shared/ui/Page";

// T34: where login and sign-up land: a section for each role the user holds (specs/09-ui.md "Home"); every user
// who isn't an admin is a customer. Each screen task adds its links to its role's section.
// T37: the Customer section links to My bookings and lists the businesses the customer has bookings with, from
// their own bookings (not a directory).
// T40: the Staff section links to the user's own availability and time off, for each business they work at.
// T41: and to their bookings and booking for a customer; the Owner section to all bookings and booking for a customer.
// T42: the Admin section links to the owners list and the add form.

interface HomeData {
  /** Businesses from the customer's bookings, by name; empty for a user who isn't a customer. */
  businesses: Business[];
  /** Business names by id for a user who is staff at several businesses (T40); empty otherwise. */
  staffBusinessNames: Record<string, string>;
}

async function homeLoader({ request }: LoaderFunctionArgs): Promise<HomeData> {
  await session.start();
  const user = session.getState().user;
  const signal = request.signal;
  const [businesses, staffBusinessNames] = await Promise.all([
    customerBusinesses(user, signal),
    staffBusinesses(user, signal),
  ]);
  return { businesses, staffBusinessNames };
}

/** The names of the businesses a user is staff at, when there are several to tell apart. */
async function staffBusinesses(user: Me | null, signal: AbortSignal): Promise<Record<string, string>> {
  const ids = [...new Set(user?.staff.map((s) => s.businessId) ?? [])];
  if (ids.length < 2) return {};
  const found = await Promise.all(
    ids.map((id) => session.authFetch<Business>(`/v1/businesses/${encodeURIComponent(id)}`, { signal })),
  );
  return Object.fromEntries(found.map((b) => [b.id, b.name]));
}

async function customerBusinesses(user: Me | null, signal: AbortSignal): Promise<Business[]> {
  if (!user || !rolesOf(user).customer) return [];
  const bookings = await allPages((cursor) =>
    session.authFetch<ListPage<Booking>>(`/v1/me/bookings${pageQuery(cursor)}`, { signal }),
  );
  const ids = [...new Set(bookings.map((b) => b.businessId))];
  const businesses = await Promise.all(
    ids.map((id) => session.authFetch<Business>(`/v1/businesses/${encodeURIComponent(id)}`, { signal })),
  );
  return businesses.sort((a, b) => a.name.localeCompare(b.name));
}

const sections: { role: keyof Roles; heading: string; text: string }[] = [
  { role: "admin", heading: "Admin", text: "Create owners and their businesses, and resend their invites." },
  { role: "owner", heading: "Owner", text: "Manage your business, its services and its staff." },
  { role: "staff", heading: "Staff", text: "See your schedule and manage your availability and time off." },
  { role: "customer", heading: "Customer", text: "Book appointments and manage your bookings." },
];

/** T42: the admin's screens (specs/09-ui.md "Admin"). */
function AdminLinks() {
  return (
    <ul>
      <li>
        <Link to="/admin/owners">Owners</Link>
      </li>
      <li>
        <Link to="/admin/owners/new">Add an owner</Link>
      </li>
    </ul>
  );
}

/** T38, T39: the owner's business page and screens (specs/09-ui.md "Home"). */
function OwnerLinks({ businessId }: { businessId: string }) {
  return (
    <ul>
      <li>
        <Link to={`/b/${businessId}`}>Your business page</Link>
      </li>
      <li>
        <Link to="/business">Business settings</Link>
      </li>
      <li>
        <Link to="/business/time-zone">Time zone</Link>
      </li>
      <li>
        <Link to="/business/services">Services</Link>
      </li>
      <li>
        <Link to="/business/staff">Staff</Link>
      </li>
      <li>
        <Link to={`/manage/${businessId}/bookings`}>All bookings</Link>
      </li>
      <li>
        <Link to={`/manage/${businessId}/book`}>Book for a customer</Link>
      </li>
    </ul>
  );
}

/** T40, T41: the staff member's bookings, availability and time off, naming the business when they work at several. */
function StaffLinks({ staff, names }: { staff: Me["staff"]; names: Record<string, string> }) {
  return (
    <ul>
      {staff.flatMap((s) => {
        const at = names[s.businessId] ? ` at ${names[s.businessId]}` : "";
        return [
          <li key={`${s.staffId}-bookings`}>
            <Link to={`/manage/${s.businessId}/bookings`}>Your bookings{at}</Link>
          </li>,
          <li key={`${s.staffId}-book`}>
            <Link to={`/manage/${s.businessId}/book`}>Book for a customer{at}</Link>
          </li>,
          <li key={`${s.staffId}-availability`}>
            <Link to={`/staff/${s.staffId}/availability`}>Your availability{at}</Link>
          </li>,
          <li key={`${s.staffId}-time-off`}>
            <Link to={`/staff/${s.staffId}/time-off`}>Your time off{at}</Link>
          </li>,
        ];
      })}
    </ul>
  );
}

function CustomerLinks({ businesses }: { businesses: Business[] }) {
  return (
    <>
      <p>
        <Link to="/bookings">My bookings</Link>
      </p>
      {businesses.length > 0 && (
        <>
          <p>Businesses you've booked with:</p>
          <ul>
            {businesses.map((b) => (
              <li key={b.id}>
                <Link to={`/b/${b.id}`}>{b.name}</Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function HomePage() {
  const { user } = useSession();
  const data = useLoaderData<HomeData>();
  if (!user) return null;
  const roles = rolesOf(user);
  const extra: Partial<Record<keyof Roles, ReactNode>> = {
    admin: <AdminLinks />,
    owner: user.ownedBusinessId && <OwnerLinks businessId={user.ownedBusinessId} />,
    staff: <StaffLinks staff={user.staff} names={data.staffBusinessNames} />,
    customer: <CustomerLinks businesses={data.businesses} />,
  };
  return (
    <Page title="Home">
      {sections
        .filter((s) => roles[s.role])
        .map((s) => (
          <section key={s.role} aria-labelledby={`home-${s.role}`}>
            <h2 id={`home-${s.role}`}>{s.heading}</h2>
            <p>{s.text}</p>
            {extra[s.role]}
          </section>
        ))}
    </Page>
  );
}

export const homeRoute: RouteObject = { path: "/home", loader: homeLoader, element: <HomePage /> };
