import type { RouteObject } from "react-router";
import { acceptInviteRoute } from "@/pages/accept-invite";
import { adminOwnersRoute, newOwnerRoute } from "@/pages/admin-owners";
import { bookingDetailRoute } from "@/pages/booking-detail";
import { businessRoute } from "@/pages/business";
import { businessSettingsRoute } from "@/pages/business-settings";
import { changePasswordRoute } from "@/pages/change-password";
import { forgotPasswordRoute } from "@/pages/forgot-password";
import { homeRoute } from "@/pages/home";
import { loginRoute } from "@/pages/login";
import { manageBookRoute } from "@/pages/manage-book";
import { manageBookingRoute } from "@/pages/manage-booking";
import { manageBookingsRoute } from "@/pages/manage-bookings";
import { manageRescheduleRoute } from "@/pages/manage-reschedule";
import { myBookingsRoute } from "@/pages/my-bookings";
import { notFoundRoute } from "@/pages/not-found";
import { ownerServicesRoute } from "@/pages/owner-services";
import { ownerStaffRoute } from "@/pages/owner-staff";
import { profileRoute } from "@/pages/profile";
import { rescheduleRoute } from "@/pages/reschedule";
import { resetPasswordRoute } from "@/pages/reset-password";
import { editServiceRoute, newServiceRoute } from "@/pages/service-form";
import { serviceSlotsRoute } from "@/pages/service-slots";
import { signUpRoute } from "@/pages/sign-up";
import { staffAvailabilityRoute } from "@/pages/staff-availability";
import { staffMemberRoute } from "@/pages/staff-member";
import { staffTimeOffRoute } from "@/pages/staff-time-off";
import { timeZoneRoute } from "@/pages/time-zone";
import { guestOnly, Loading, requireUser, RootError, RootLayout, UserLayout } from "./layouts";

/** The root route around `children`: focus on navigation, unhandled errors, and the not-found page last (T33). */
export function rootRoute(children: RouteObject[]): RouteObject {
  return {
    element: <RootLayout />,
    errorElement: <RootError />,
    HydrateFallback: Loading,
    children: [...children, notFoundRoute],
  };
}

/** Every route of the app (React Router 8, library data mode). Screen tasks add theirs to the right group. */
export const routes: RouteObject[] = [
  rootRoute([
    // Visitors only (T34).
    { loader: guestOnly, children: [loginRoute, signUpRoute] },
    // Anyone: the emailed links work whether or not someone is logged in (T35).
    forgotPasswordRoute,
    acceptInviteRoute,
    resetPasswordRoute,
    // Logged-in users (T34).
    {
      loader: requireUser,
      element: <UserLayout />,
      children: [
        homeRoute,
        profileRoute,
        changePasswordRoute,
        businessRoute,
        serviceSlotsRoute,
        myBookingsRoute,
        bookingDetailRoute,
        rescheduleRoute,
        // The owner's screens (T38, T39).
        businessSettingsRoute,
        timeZoneRoute,
        ownerServicesRoute,
        newServiceRoute,
        editServiceRoute,
        ownerStaffRoute,
        staffMemberRoute,
        // Staff for themselves, the owner for any member (T40).
        staffAvailabilityRoute,
        staffTimeOffRoute,
        // Bookings for staff (their own) and the owner (all) (T41).
        manageBookingsRoute,
        manageBookRoute,
        manageBookingRoute,
        manageRescheduleRoute,
        // The admin's screens (T42).
        adminOwnersRoute,
        newOwnerRoute,
      ],
    },
  ]),
];
