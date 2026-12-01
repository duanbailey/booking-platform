// T44: settings shared by the end-to-end suite's config, API start script, seeding and tests.

/** The API the suite starts, on its own port and database, so the local dev data is never touched. */
export const API_PORT = 5207;
/** The built app (vite preview), forwarding /v1 to that API. */
export const APP_PORT = 4273;
export const APP_URL = `https://localhost:${APP_PORT}`; // self-signed (vite.config.ts)
export const API_URL = `http://localhost:${API_PORT}`;
/** docker-compose.yml's MySQL, database booking_e2e (dropped and migrated on every run). */
export const DB_NAME = "booking_e2e";
export const CONNECTION_STRING = `Server=localhost;Port=3307;Database=${DB_NAME};User ID=root;Password=localdev;`;

/** Every seeded account's password (local test data only). */
export const PASSWORD = "e2e password 1";

export const USERS = {
  admin: { name: "Ada Admin", email: "ada@e2e.test" },
  owner: { name: "Olive Owner", email: "olive@e2e.test" },
  staff: { name: "Sam Ortiz", email: "sam@e2e.test" },
  customer: { name: "Cara Customer", email: "cara@e2e.test" },
} as const;

export type Role = keyof typeof USERS;

/** What seeding made (e2e/.state.json), for building the screens' addresses. */
export interface SeedState {
  businessId: string;
  serviceId: string;
  ownerStaffId: string;
  samStaffId: string;
  bookingId: string;
}
