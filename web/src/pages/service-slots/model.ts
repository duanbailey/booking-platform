import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { session } from "@/entities/session";
import { ApiError } from "@/shared/api/client";
import { allPages, pageQuery, type Booking, type Business, type Page, type Staff } from "@/shared/api/pages";
import type { components } from "@/shared/api/schema";
import { loadSlotRange, type SlotRangeData } from "@/widgets/slot-picker";

// T36: data for a service's slots page and the booking action (specs/09-ui.md "Find a slot", "Book").

type ServiceDetail = components["schemas"]["ServiceDetail"];

export interface SlotsData {
  business: Business;
  service: ServiceDetail;
  /** Staff names by staffId (listStaff). */
  staffNames: Record<string, string>;
  /** None for a removed service, which has no slots (T39a). */
  range: SlotRangeData | null;
}

export async function slotsLoader({ params, request }: LoaderFunctionArgs): Promise<SlotsData> {
  const businessId = encodeURIComponent(params.businessId ?? "");
  const serviceId = encodeURIComponent(params.serviceId ?? "");
  const signal = request.signal;
  const [business, service, staff] = await Promise.all([
    session.authFetch<Business>(`/v1/businesses/${businessId}`, { signal }),
    session.authFetch<ServiceDetail>(`/v1/services/${serviceId}`, { signal }),
    allPages((cursor) =>
      session.authFetch<Page<Staff>>(`/v1/businesses/${businessId}/staff${pageQuery(cursor)}`, { signal }),
    ),
  ]);
  const range = service.removedAt
    ? null
    : await loadSlotRange(params.serviceId ?? "", business, new URL(request.url), signal);
  return { business, service, staffNames: Object.fromEntries(staff.map((s) => [s.staffId, s.name])), range };
}

/** The booking action's answer, tagged with the review's Idempotency-Key so the screen can match it. */
export type BookAnswer = { key: string } & ({ booked: Booking } | { error: ApiError });

/** Books the reviewed slot with one Idempotency-Key per review (T29); `confirm` carries R4's confirmed ids. */
export async function bookAction({ params, request }: ActionFunctionArgs): Promise<BookAnswer> {
  const form = await request.formData();
  const key = String(form.get("key") ?? "");
  const confirm = String(form.get("confirm") ?? "");
  try {
    const booked = await session.authFetch<Booking>("/v1/bookings", {
      method: "POST",
      headers: { "Idempotency-Key": key },
      body: {
        serviceId: params.serviceId,
        staffId: String(form.get("staffId") ?? ""),
        startUtc: String(form.get("startUtc") ?? ""),
        ...(confirm ? { confirm: { affectedBookingIds: confirm.split(",") } } : {}),
      },
      signal: request.signal,
    });
    return { key, booked };
  } catch (error) {
    if (error instanceof ApiError) return { key, error };
    throw error;
  }
}
