// What a registered server is called, how it stands for its user, and what can be done with
// it then.
import { never } from "../never";
import { W } from "../words";
import type { Remote } from "./api";

/** What a server is called: its label, with its address where that alone could be taken for
 * another one, or for this computer. */
export function nameOf(server: Remote, all: Remote[]): string {
  const { id, label, base_url } = server;
  const twice =
    label === W.remotes.apps.here ||
    all.some((other) => other.id !== id && other.label === label);
  return twice
    ? W.remotes.apps.apart(label, base_url.replace("https://", ""))
    : label;
}

/** By what matters most: that there is no sign-in to it, then what it cannot do. */
export type Standing =
  | "signed_out"
  | "expired"
  /** The system's store of secrets did not say. */
  | "unknown"
  | "not_open"
  | "legacy"
  | "per_subject"
  /** Good until the app ends, and for the app alone. */
  | "session"
  | "good";

export function standing(server: Remote): Standing {
  switch (server.signed_in) {
    case "signed_out":
    case "expired":
      return server.signed_in;
    case "keychain_unavailable":
      return "unknown";
    case "yes":
      if (server.api !== "v1") return server.api;
      return server.kept === "session" ? "session" : "good";
    default:
      return never(server.signed_in);
  }
}

/** Nothing is wrong where the user signed out, nor where all is well. */
export const isWrong = (s: Standing) => s !== "good" && s !== "signed_out";

export type Op = "open" | "check" | "sign_in" | "sign_out" | "remove";

/** What can be done with a server, what helps most first. */
export function opsOf(s: Standing): [Op, ...Op[]] {
  switch (s) {
    case "good":
    case "session":
      return ["open", "check", "sign_out", "remove"];
    // It can have been set up for it since, or updated.
    case "not_open":
    case "legacy":
    case "per_subject":
      return ["check", "sign_out", "remove"];
    // A check has the store of secrets asked again.
    case "unknown":
      return ["check", "sign_in", "remove"];
    case "signed_out":
    case "expired":
      return ["sign_in", "remove"];
    default:
      return never(s);
  }
}

export interface Note {
  of: Exclude<Standing, "good">;
  /** The button wanted most is for what it says. */
  helped?: boolean;
  /** AI apps can use the server all the same. */
  forApps?: boolean;
}

/** What is said of a server above its facts: of its standing, and that its sign-in ends with
 * the app, where something else is said first. */
export function notesOf(server: Remote): Note[] {
  const now = standing(server);
  if (now === "good") return [];
  if (now === "session") return [{ of: now }];
  if (now !== "not_open" && now !== "legacy" && now !== "per_subject")
    return [{ of: now, helped: true }];
  return server.kept === "session"
    ? [{ of: now, helped: true }, { of: "session" }]
    : [{ of: now, helped: true, forApps: true }];
}
