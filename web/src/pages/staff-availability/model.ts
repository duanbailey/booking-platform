import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { session } from "@/entities/session";
import { loadStaffMember, type StaffMember } from "@/entities/staff-member";
import { ApiError } from "@/shared/api/client";
import type { Page } from "@/shared/api/pages";
import type { components } from "@/shared/api/schema";
import { todayIn } from "@/shared/lib/time";

// T40: data for a staff member's availability page: weekly hours and date exceptions from today (R8), and their
// changes, each with the R6 confirm pattern (specs/04-api.openapi.yaml).

export type WeeklyAvailability = components["schemas"]["WeeklyAvailability"];
export type WeeklyBlock = WeeklyAvailability["blocks"][number];
export type DateException = components["schemas"]["DateException"];
export type LocalTimeRange = components["schemas"]["LocalTimeRange"];

export interface AvailabilityData {
  member: StaffMember;
  weekly: WeeklyAvailability;
  exceptions: Page<DateException>;
  /** The list's address without a cursor, for Show more. */
  exceptionsPath: `/v1/${string}`;
}

export async function availabilityLoader({ params, request }: LoaderFunctionArgs): Promise<AvailabilityData> {
  const signal = request.signal;
  const member = await loadStaffMember(params.staffId ?? "", signal);
  const staffPath = `/v1/staff/${encodeURIComponent(member.staffId)}` as const;
  const exceptionsPath = `${staffPath}/date-exceptions?from=${todayIn(member.business.timeZone)}&limit=50` as const;
  const [weekly, exceptions] = await Promise.all([
    session.authFetch<WeeklyAvailability>(`${staffPath}/weekly-availability`, { signal }),
    session.authFetch<Page<DateException>>(exceptionsPath, { signal }),
  ]);
  return { member, weekly, exceptions, exceptionsPath };
}

/** Each change carries the attempt's key and the booking ids confirmed (none on the first try). */
export type AvailabilityRequest =
  | { intent: "weekly"; key: string; confirm: string[]; blocks: WeeklyBlock[] }
  | { intent: "exception"; key: string; confirm: string[]; form: string; date: string; ranges: LocalTimeRange[] | null }
  | { intent: "removeException"; key: string; confirm: string[]; date: string };

export type AvailabilityAnswer = AvailabilityRequest & ({ done: true } | { error: ApiError });

export async function availabilityAction({ params, request }: ActionFunctionArgs): Promise<AvailabilityAnswer> {
  await session.start();
  const sent = (await request.json()) as AvailabilityRequest;
  const staffPath = `/v1/staff/${encodeURIComponent(params.staffId ?? "")}` as const;
  const confirm = sent.confirm.length > 0 ? { confirm: { affectedBookingIds: sent.confirm } } : {};
  const signal = request.signal;
  try {
    if (sent.intent === "weekly") {
      await session.authFetch(`${staffPath}/weekly-availability`, {
        method: "PUT",
        body: { blocks: sent.blocks, ...confirm },
        signal,
      });
    } else if (sent.intent === "exception") {
      const body = sent.ranges === null ? { unavailable: true } : { ranges: sent.ranges };
      await session.authFetch(`${staffPath}/date-exceptions/${encodeURIComponent(sent.date)}`, {
        method: "PUT",
        body: { ...body, ...confirm },
        signal,
      });
    } else {
      // DELETE has no body, so the confirmation goes in the query (deleteDateException).
      const query =
        sent.confirm.length > 0 ? `?confirmAffectedBookingIds=${encodeURIComponent(sent.confirm.join(","))}` : "";
      await session.authFetch(`${staffPath}/date-exceptions/${encodeURIComponent(sent.date)}${query}`, {
        method: "DELETE",
        signal,
      });
    }
    return { ...sent, done: true };
  } catch (error) {
    if (error instanceof ApiError) return { ...sent, error };
    throw error;
  }
}
