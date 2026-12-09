import { useSyncExternalStore } from "react";
import { session, type SessionState } from "./model";

export {
  businessRole,
  notFoundError,
  ownedBusinessId,
  rolesOf,
  session,
  type BusinessRole,
  type AuthToken,
  type Me,
  type Roles,
  type SessionState,
} from "./model";

/** The session state, re-rendering when it changes. */
export function useSession(): SessionState {
  return useSyncExternalStore(session.subscribe, session.getState);
}
