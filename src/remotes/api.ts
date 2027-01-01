// What the screens ask of the app about CPersona servers on other computers: one typed
// function for each command. The app itself keeps the sign-ins, and nothing here ever has a
// token but the one the user is entering. Only the desktop app has servers registered, so in
// a browser there are none to ask about.
import { invoke } from "@tauri-apps/api/core";
import type { AppId } from "../connections/apps";

/** A registered server. Its memories are read by `apiGet` with `{ kind: "remote", id }`. */
export interface Remote {
  /** `r_` and eight hexadecimal digits. */
  id: string;
  /** What the user calls it, or its host. */
  label: string;
  base_url: string;
  /** What a user enters in an AI app that cannot be connected from here. */
  mcp_url: string;
  /** The host, and its port where that is not 443. */
  host: string;
  /** The host's name in its own script, where that is not Latin. The two are shown together,
   * as one name can look like another. */
  host_in_script: string | null;
  auth: "oauth" | "token";
  /** Who the sign-in is with, and the client this app is there; null with a token. Who runs
   * the server names the two to let the app in. */
  issuer: string | null;
  client_id: string | null;
  /** Whether its memories can be read here: a server that has not turned that on
   * ("not_open"), one from before it could ("legacy") and one that keeps the records of each
   * user apart ("per_subject") can only be used by AI apps. `check` tells when it can. */
  api: "v1" | "not_open" | "legacy" | "per_subject";
  /** Null where the server does not say it, as all before 2.7 do not. */
  server_version: string | null;
  signed_in: "yes" | "expired" | "signed_out" | "keychain_unavailable";
  /** Where the sign-in is kept: in the system's store of secrets, or in this app until it
   * ends, where that cannot be used. AI apps cannot reach the server with the second. */
  kept: "keychain" | "session" | null;
  /** The AI apps whose settings name it, be it in one folder only: those `remove` tells of. */
  apps: AppId[];
  /** Seconds since 1970: when it was registered, and last looked at. */
  added_at: number;
  checked_at: number;
}

/** The registered servers. */
export interface Listed {
  servers: Remote[];
  /** The ids of those this version of the app cannot read. They are not removed: a later
   * version registered them, through which an AI app can go on using them. */
  unread: string[];
}

/** What is at an address, before the user signs in there. */
export interface Probed {
  base_url: string;
  host: string;
  host_in_script: string | null;
  /** The way to sign in to offer first. A token can be entered in any case. */
  sign_in: "oauth" | "token";
  /** Who the sign-in in the browser is with. */
  issuer: string | null;
  /** The user has to enter a client id for that. */
  client_id_needed: boolean;
  /** The user did not come back from the last sign-in in the browser to this registered
   * server. They can have closed the page, or the sign-in server showed them there that it
   * does not know the app any more, which it tells nobody else. Offer `register_again` then.
   * Always false for a server that is not registered yet. */
  may_register_again: boolean;
}

/** How the user signs in: with an access token, or in the browser. A client id is entered
 * only where who runs the sign-in server gave one. `issuer` is the one of `Probed` that the
 * user was shown: where the server names another by then, it fails with "bad_sign_in_server"
 * and no browser is opened. `register_again` has the app register itself anew and not use the
 * client it is there, for `Probed.may_register_again`. It is for the user to say: who runs the
 * server may have let in the client of before alone, and has to let in the new one then. */
export type SignIn =
  | { kind: "token"; token: string }
  | {
      kind: "oauth";
      client_id?: string;
      issuer?: string;
      register_again?: boolean;
    };

/** Why something about a server was not done. `message` is for a report, in English. */
export type RemoteError =
  /** What was entered is no address of a server; why is told by `why`. */
  | {
      kind: "bad_address";
      why:
        | "empty"
        | "spaces"
        | "not_https"
        | "user"
        | "query"
        | "fragment"
        | "unreadable";
    }
  /** It is registered already, by this id. */
  | { kind: "duplicate"; id: string }
  | { kind: "unknown_remote" }
  /** Something answers there, and it is no CPersona. */
  | { kind: "not_cpersona" }
  /** It sends requests on to another address, which is not followed. */
  | { kind: "sends_on" }
  /** It failed, with this HTTP status. */
  | { kind: "server_fails"; status: number }
  /** It, or its sign-in server, was not reached. */
  | { kind: "offline"; message: string }
  /** The system does not trust its certificate. */
  | { kind: "untrusted"; message: string }
  /** What was entered is no access token: it has a space, for one. */
  | { kind: "bad_token" }
  /** The server does not take the token. */
  | { kind: "token_refused" }
  /** The server takes no sign-in in the browser. */
  | { kind: "no_oauth" }
  /** What the server says of its sign-in does not pass a check. */
  | { kind: "bad_sign_in_server"; message: string }
  | { kind: "client_id_needed" }
  /** The sign-in server refused, with OAuth's word for why: "access_denied" when the user
   * did. */
  | { kind: "sign_in_refused"; error: string }
  /** The user did not sign in within five minutes. */
  | { kind: "timed_out" }
  /** `cancel` ended it, or another sign-in in the browser that was begun, or that the server
   * was removed or signed out of. */
  | { kind: "cancelled" }
  | { kind: "no_browser"; message: string }
  /** The user has to sign in first. */
  | { kind: "auth_expired" }
  | { kind: "keychain_unavailable"; message: string }
  /** The list of servers cannot be read or written, and was left as it is. */
  | { kind: "list_unusable"; message: string };

/** What came of removing a server: whether it was, and the AI apps whose settings name it. */
export interface Removed {
  removed: boolean;
  apps: AppId[];
}

export const remotes = {
  list: () => invoke<Listed>("remotes"),
  probe: (url: string) => invoke<Probed>("remote_probe", { url }),
  /** The same of a registered server, before the user signs in to it again. */
  probeAgain: (id: string) => invoke<Probed>("remote_probe", { id }),
  /** Registers a server once the user is signed in to it. In the browser that takes until
   * they are done there. An empty `label` has it called by its host. */
  add: (url: string, label: string, signIn: SignIn) =>
    invoke<Remote>("remote_add", { url, label, signIn }),
  /** Signs in again to a registered server. */
  signIn: (id: string, signIn: SignIn) =>
    invoke<Remote>("remote_sign_in", { id, signIn }),
  /** Ends the sign-in that is underway, whatever it is at: no browser is opened after it, and
   * nothing is registered. One that was already being kept is kept, and answers so. */
  cancel: () => invoke<void>("remote_cancel"),
  /** Looks at a server again, as after it was updated. */
  check: (id: string) => invoke<Remote>("remote_check", { id }),
  /** Ends the sign-in to a server, which stays registered. */
  signOut: (id: string) => invoke<Remote>("remote_sign_out", { id }),
  /** Removes a server and the sign-in to it. While AI apps use it, it is removed only
   * `anyway`: first ask without, and tell the user which those are. */
  remove: (id: string, anyway: boolean) =>
    invoke<Removed>("remote_remove", { id, anyway }),
};

/** What one of the above failed with. */
export function asRemoteError(e: unknown): RemoteError {
  if (e && typeof e === "object" && "kind" in e) return e as RemoteError;
  return { kind: "offline", message: String(e) };
}
