import { Link } from "react-router";
import { whose, type StaffMember } from "./model";

/**
 * The top of a member's availability and time off pages (T40): the way back to the member's page for the owner, the
 * business's zone the times are in (R2), and a link to the other page.
 */
export function MemberIntro({ member, other }: { member: StaffMember; other: "availability" | "time off" }) {
  const path = `/staff/${member.staffId}/${other === "availability" ? "availability" : "time-off"}`;
  return (
    <>
      {member.owner && (
        <p>
          <Link to={`/business/staff/${member.staffId}`}>Back to {member.name}</Link>
        </p>
      )}
      <p>
        Times are in {member.business.timeZone}, {member.business.name}'s time zone.
      </p>
      <p>
        <Link to={path}>{whose(member, other)}</Link>
      </p>
    </>
  );
}
