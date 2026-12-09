import type { RouteObject } from "react-router";
import { useLoaderData } from "react-router";
import { MemberIntro, whose } from "@/entities/staff-member";
import { Page } from "@/shared/ui/Page";
import { DateExceptions } from "./DateExceptions";
import { availabilityAction, availabilityLoader, type AvailabilityData } from "./model";
import { WeeklyHours } from "./WeeklyHours";

// T40: a staff member's availability (R6, R8): weekly hours and date exceptions, for the staff member themselves or
// the owner (specs/09-ui.md "Availability").

function AvailabilityPage() {
  const { member, weekly, exceptions, exceptionsPath } = useLoaderData<AvailabilityData>();
  return (
    <Page title={whose(member, "availability")}>
      <MemberIntro member={member} other="time off" />
      {/* Keyed by the member, so another member's page starts afresh; a reload after saving keeps what's on screen. */}
      <WeeklyHours key={`weekly-${member.staffId}`} member={member} saved={weekly} />
      <DateExceptions key={`exceptions-${member.staffId}`} member={member} first={exceptions} path={exceptionsPath} />
    </Page>
  );
}

export const staffAvailabilityRoute: RouteObject = {
  path: "/staff/:staffId/availability",
  loader: availabilityLoader,
  action: availabilityAction,
  element: <AvailabilityPage />,
};
