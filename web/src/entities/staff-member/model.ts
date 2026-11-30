import { session } from "@/entities/session";
import { ApiError } from "@/shared/api/client";
import type { Business, StaffDetails } from "@/shared/api/pages";

// T40: whose availability or time off a page shows. A staff member sees their own (their staff rows in getMe); the
// owner any member of their business (getStaff). The app doesn't show a colleague's, though the API would let staff
// view it (decided 2026-11-30), so anyone else gets the not-found page.

export interface StaffMember {
  staffId: string;
  /** The caller's own staff row. */
  self: boolean;
  /** The caller owns the member's business (also on their own staff row), so the member's page is theirs to go back to. */
  owner: boolean;
  /** The member's name (the caller's own name on their own row). */
  name: string;
  business: Business;
}

const notFound = () => new ApiError({
  status: 404, code: "NotFound", message: "Not your staff row.", rule: null, details: {}, correlationId: undefined,
});

export async function loadStaffMember(staffId: string, signal: AbortSignal): Promise<StaffMember> {
  await session.start();
  const user = session.getState().user;
  const own = user?.staff.find((s) => s.staffId === staffId);
  let businessId: string;
  let name: string;
  if (own) {
    businessId = own.businessId;
    name = user!.name;
  } else if (user?.ownedBusinessId) {
    // getStaff answers 403 for a member of another business; to this owner that is someone else's page (not found).
    const member = await session.authFetch<StaffDetails>(`/v1/staff/${encodeURIComponent(staffId)}`, { signal })
      .catch((error: unknown) => {
        throw error instanceof ApiError && error.code === "Forbidden" ? notFound() : error;
      });
    businessId = member.businessId;
    name = member.name;
  } else {
    throw notFound();
  }
  const business = await session.authFetch<Business>(`/v1/businesses/${encodeURIComponent(businessId)}`, { signal });
  return { staffId, self: Boolean(own), owner: user!.ownedBusinessId === businessId, name, business };
}

/** E.g. "Your availability" or "Sam Ortiz's availability". */
export function whose(member: StaffMember, thing: string): string {
  return member.self ? `Your ${thing}` : `${member.name}'s ${thing}`;
}
