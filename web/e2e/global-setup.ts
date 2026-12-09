// T44: seeds the end-to-end suite's database through the API (and the admin script for the first admin), then saves
// the IDs the screens' addresses need in e2e/.state.json. Runs after Playwright has started the API (start-api.mjs),
// which dropped and migrated the database, so every run starts from the same data.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { API_URL, CONNECTION_STRING, PASSWORD, USERS, type SeedState } from "./env";

const here = fileURLToPath(new URL(".", import.meta.url));
const bin = path.resolve(here, "../../src/BookingPlatform.Api/bin/Debug/net10.0");

async function call<T>(
  method: string,
  url: string,
  token: string | null,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const response = await fetch(`${API_URL}${url}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${url}: ${response.status} ${text}`);
  return (text ? JSON.parse(text) : undefined) as T;
}

/** Signs up (every seeded account gets a password this way) and returns the access token. */
async function register(user: { name: string; email: string }): Promise<string> {
  const body = await call<{ accessToken: string }>("POST", "/v1/auth/register", null, {
    name: user.name,
    email: user.email,
    password: PASSWORD,
    timeZone: "America/New_York",
  });
  return body.accessToken;
}

async function login(email: string): Promise<string> {
  return (await call<{ accessToken: string }>("POST", "/v1/auth/login", null, { email, password: PASSWORD }))
    .accessToken;
}

/** The business's local date, `days` from today, as YYYY-MM-DD. */
function localDate(days: number): string {
  const date = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(date);
}

export default async function globalSetup() {
  const adminToken = await register(USERS.admin);
  // The first admin can only come from the operator script (bootstrap, T6).
  execFileSync("dotnet", ["BookingPlatform.Api.dll", "admin", "grant", USERS.admin.email], {
    cwd: bin,
    stdio: "inherit",
    env: { ...process.env, ASPNETCORE_ENVIRONMENT: "Development", ConnectionStrings__BookingDb: CONNECTION_STRING },
  });

  await register(USERS.owner);
  await register(USERS.staff);
  const customerToken = await register(USERS.customer);

  const business = await call<{ id: string }>("POST", "/v1/admin/owners", adminToken, {
    ownerName: USERS.owner.name,
    ownerEmail: USERS.owner.email,
    businessName: "Cut & Dry",
    businessTimeZone: "America/New_York",
  });
  // An owner who hasn't set a password yet, so the admin's list offers Resend invite.
  await call("POST", "/v1/admin/owners", adminToken, {
    ownerName: "Pat Pending",
    ownerEmail: "pat@e2e.test",
    businessName: "Pat's Pets",
    businessTimeZone: "Europe/London",
  });

  const ownerToken = await login(USERS.owner.email);
  const service = await call<{ id: string }>("POST", `/v1/businesses/${business.id}/services`, ownerToken, {
    name: "Haircut",
    description: "A wash, cut and style.",
    durationMinutes: 60,
    bufferBeforeMinutes: 10,
    bufferAfterMinutes: 5,
    price: "45.00",
  });
  const ownerStaff = await call<{ staffId: string }>("POST", `/v1/businesses/${business.id}/staff`, ownerToken, {
    name: USERS.owner.name,
    email: USERS.owner.email,
  });
  const sam = await call<{ staffId: string }>("POST", `/v1/businesses/${business.id}/staff`, ownerToken, {
    name: USERS.staff.name,
    email: USERS.staff.email,
  });

  // Every day 09:00-17:00 for both, so slots exist whatever day the suite runs.
  const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const blocks = days.map((dayOfWeek) => ({ dayOfWeek, startLocal: "09:00", endLocal: "17:00" }));
  for (const staffId of [ownerStaff.staffId, sam.staffId]) {
    await call("PUT", `/v1/staff/${staffId}/services`, ownerToken, { serviceIds: [service.id] });
    await call("PUT", `/v1/staff/${staffId}/weekly-availability`, ownerToken, { blocks });
  }

  // Cara books Sam's first slot two days ahead: outside the 24-hour cancellation window (R4), so her booking offers
  // Cancel and Reschedule.
  const { slots } = await call<{ slots: { staffId: string; startUtc: string }[] }>(
    "GET",
    `/v1/services/${service.id}/slots?from=${localDate(2)}&to=${localDate(8)}&staffId=${sam.staffId}`,
    customerToken,
  );
  const slot = slots[0];
  if (!slot) throw new Error("No slot to book in the seed data.");
  const booking = await call<{ id: string }>(
    "POST",
    "/v1/bookings",
    customerToken,
    { serviceId: service.id, staffId: sam.staffId, startUtc: slot.startUtc },
    { "Idempotency-Key": randomUUID() },
  );

  const state: SeedState = {
    businessId: business.id,
    serviceId: service.id,
    ownerStaffId: ownerStaff.staffId,
    samStaffId: sam.staffId,
    bookingId: booking.id,
  };
  writeFileSync(path.join(here, ".state.json"), JSON.stringify(state, null, 2));
}
