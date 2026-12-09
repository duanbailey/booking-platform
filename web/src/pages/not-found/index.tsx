import type { RouteObject } from "react-router";
import { Link } from "react-router";
import { Page } from "@/shared/ui/Page";

// T33: any path no route matches. The wording is NotFound's (specs/09-ui.md "Errors"). T44: a link out, since a visitor
// has no header; `/` is login, and sends someone logged in on to /home.
function NotFoundPage() {
  return (
    <Page title="Page not found">
      <p>We couldn't find what you were looking for.</p>
      <p>
        <Link to="/">Go to the home page</Link>
      </p>
    </Page>
  );
}

export const notFoundRoute: RouteObject = { path: "*", element: <NotFoundPage /> };
