import { session } from "@/entities/session";
import { ApiError } from "@/shared/api/client";
import type { Business, Slot } from "@/shared/api/pages";
import { addDays, formatDate, formatMinutes, formatTimes, localDateOf, todayIn } from "@/shared/lib/time";

// The slot picker's data and wording, shared by booking (T36) and rescheduling (T37). specs/09-ui.md.

export interface SlotRangeData {
  /** The business-local dates shown, both inclusive (ADR 0005). */
  from: string;
  to: string;
  /** The open slots, or null when the range was refused (rangeError). */
  slots: Slot[] | null;
  /** RangeTooLong or ValidationFailed for the dates. */
  rangeError: ApiError | null;
}

/**
 * The slots for the page URL's ?from=&to= (default: today and the next 6 days in the business's zone, decided
 * 2026-11-27), only `staffId`'s when given, and those inside the minimum notice too when `ignoreMinimumNotice` (T41:
 * the R3 override). A refused range is returned, not thrown, so the page can show it.
 */
export async function loadSlotRange(
  serviceId: string,
  business: Business,
  url: URL,
  signal: AbortSignal,
  staffId?: string,
  ignoreMinimumNotice = false,
): Promise<SlotRangeData> {
  const from = url.searchParams.get("from") || todayIn(business.timeZone);
  const to = url.searchParams.get("to") || addDays(from, 6);
  const staff =
    (staffId ? `&staffId=${encodeURIComponent(staffId)}` : "") +
    (ignoreMinimumNotice ? "&ignoreMinimumNotice=true" : "");
  try {
    const answer = await session.authFetch<{ slots: Slot[] }>(
      `/v1/services/${encodeURIComponent(serviceId)}/slots?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${staff}`,
      { signal },
    );
    return { from, to, slots: answer.slots, rangeError: null };
  } catch (error) {
    if (!(error instanceof ApiError) || !["RangeTooLong", "ValidationFailed"].includes(error.code)) throw error;
    return { from, to, slots: null, rangeError: error };
  }
}

/** Codes that refuse a picked slot: the picker goes back to the (reloaded) slots with a message. */
export const refusals = ["SlotConflict", "MinimumNotice", "SlotUnavailable"];

/** E.g. "2 hours' notice", "1 hour's notice". */
function notice(minutes: number): string {
  const text = formatMinutes(minutes);
  return `${text}${text.endsWith("s") ? "'" : "'s"} notice`;
}

/** Why a picked slot was refused (R7, R3, R8), naming the requested slot for a conflict (specs/09-ui.md). */
export function refusalMessage(refusal: ApiError, slot: Slot, business: Business, staffName: string): string {
  if (refusal.code === "SlotConflict") {
    return (
      `Sorry, that time was just taken: ${formatTimes(slot.startUtc, slot.endUtc, business.timeZone)} with ` +
      `${staffName} on ${formatDate(localDateOf(slot.startUtc, business.timeZone))}. Please choose another time.`
    );
  }
  if (refusal.code === "MinimumNotice") {
    return `That time is too soon to book. ${business.name} needs at least ${notice(Number(refusal.details.minNoticeMinutes))}.`;
  }
  return "That time is no longer available. Please choose another time.";
}
