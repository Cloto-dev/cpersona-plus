// What the screens say of looking at the memories of a CPersona on another computer, by name,
// and what is said of each server and of each error.
import type { ApiError } from "../api";
import { W } from "../words";
import type { Remote } from "./api";

export const VIEWING = W.viewing;

export const option = ({ label, api, signed_in }: Remote) =>
  VIEWING.option(
    label,
    api === "v1" ? VIEWING.standing[signed_in] : VIEWING.hidden,
  );

/** Why a server's memories are not shown: the heading of the screen in their place, what it
 *  says under it, and the line of the process screen's row. */
export function whyNot(error: ApiError): {
  title: string;
  text: string;
  line: string;
} {
  const says = VIEWING.whyNot;
  switch (error.kind) {
    case "auth_expired":
    case "legacy_server":
    case "per_subject":
    case "unreachable":
    case "untrusted":
    case "unknown_remote":
    case "unread_remote":
    case "keychain_unavailable":
      return says[error.kind];
    case "not_open":
      return { ...says.not_open, text: says.not_open.text(error.version) };
    case "http":
      return error.status === 403 ? says.forbidden : says.other;
    default:
      return says.other;
  }
}
