// What the screens say of the remote servers, by name, and what is said of each error.
import { W } from "../words";
import type { RemoteError } from "./api";

export const WORDS = W.remotes;

/** What happened, and what to do then. */
export function errorText(e: RemoteError): string {
  const says = W.remotes.errors;
  switch (e.kind) {
    case "bad_address":
      return says.bad_address[e.why];
    case "server_fails":
      return says.server_fails(e.status);
    case "sign_in_refused":
      return e.error === "access_denied"
        ? says.sign_in_refused.byUser
        : says.sign_in_refused.byServer(e.error);
    default:
      return says[e.kind];
  }
}

/** The app's own English words for a report, where there are any. */
export const errorDetails = (e: RemoteError): string | null =>
  "message" in e && e.message ? e.message : null;
