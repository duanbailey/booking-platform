import { always, json, me, mockApi, token, type Answer } from "./api";

// A business for screen tests (T37 onwards): Cut & Dry in New York, a 24-hour cancellation window, Haircut, and
// two staff members. The clock is Monday 30 November 2026, 12:00 UTC (07:00 in New York); see freezeClock.

export const NOW = "2026-11-30T12:00:00Z";

export const business = {
  id: "b1",
  name: "Cut & Dry",
  timeZone: "America/New_York",
  minNoticeMinutes: 120,
  cancellationWindowHours: 24,
  maxAdvanceDays: 21,
  slotStepMinutes: 30,
};
export const haircut = {
  id: "svc1",
  businessId: "b1",
  name: "Haircut",
  description: "Wash, cut and dry.",
  durationMinutes: 60,
  bufferBeforeMinutes: 10,
  bufferAfterMinutes: 5,
  price: "45.00",
};
export const staffPage = {
  items: [
    { staffId: "s1", businessId: "b1", userId: "u1", name: "Olive Owner", removedAt: null },
    { staffId: "s2", businessId: "b1", userId: "u2", name: "Sam Staff", removedAt: null },
  ],
  nextCursor: null,
};

/** A booking of Haircut with Olive Owner (s1) for Cara Customer. */
export function booking(id: string, startUtc: string, endUtc: string, over: Record<string, unknown> = {}) {
  return {
    id,
    businessId: "b1",
    businessTimeZone: "America/New_York",
    serviceId: "svc1",
    staffId: "s1",
    customer: { userId: "u9", name: "Cara Customer", email: "cara@example.test", timeZone: "America/New_York" },
    startUtc,
    endUtc,
    status: "Confirmed",
    cancelledAt: null,
    cancellationReason: null,
    ...over,
  };
}

export const page = (items: unknown[], nextCursor: string | null = null) => json(200, { items, nextCursor });

export const KEYS = {
  REFRESH: "POST /v1/auth/refresh",
  ME: "GET /v1/me",
  BUSINESS: "GET /v1/businesses/b1",
  SERVICE: "GET /v1/services/svc1",
  STAFF: "GET /v1/businesses/b1/staff?limit=200",
  /** Every booking of the customer, for the home page's businesses (T37). */
  ALL_MY_BOOKINGS: "GET /v1/me/bookings?limit=200",
};

/** A logged-in customer in `zone`, the business's data (answered every time), and `extra`. */
export function customerApi(extra: Record<string, Answer[]> = {}, zone = "America/New_York") {
  return worldApi(me({}, "Cara Customer", zone), extra);
}

/** The business's owner, Olive Owner (user u1, also staff s1), with the business's data and `extra`. */
export function ownerApi(extra: Record<string, Answer[]> = {}) {
  return worldApi(me({ owner: true, staff: true }, "Olive Owner"), extra);
}

/**
 * Sam Staff (user u2, staff s2), who is only staff, with the business's data and `extra` (T40). `more` adds staff rows
 * at other businesses.
 */
export function staffApi(extra: Record<string, Answer[]> = {}, more: { staffId: string; businessId: string }[] = []) {
  return worldApi(
    json(200, {
      id: "u2",
      email: "sam@example.test",
      name: "Sam Staff",
      timeZone: "America/New_York",
      isAdmin: false,
      ownedBusinessId: null,
      staff: [{ staffId: "s2", businessId: "b1" }, ...more],
    }),
    extra,
  );
}

function worldApi(user: Response, extra: Record<string, Answer[]>) {
  return mockApi({
    [KEYS.REFRESH]: [token("a1")],
    [KEYS.ME]: [user],
    [KEYS.BUSINESS]: [always(() => json(200, business))],
    [KEYS.SERVICE]: [always(() => json(200, haircut))],
    [KEYS.STAFF]: [always(() => json(200, staffPage))],
    [KEYS.ALL_MY_BOOKINGS]: [always(() => page([]))],
    ...extra,
  });
}
