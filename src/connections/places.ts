// The places an AI app can be connected to: this computer's CPersona, and those of the
// registered servers. A user who has no server has nothing to choose, and the rows are then
// as they are without this.
import type { Target } from "../api";
import type { Remote } from "../remotes/api";
import { nameOf } from "../remotes/standing";
import { WORDS } from "../remotes/words";
import { type Aim, type Conn, connected, type Note, type Reason } from "./apps";

/** Tells the places apart: a server by its id. */
export const placeKey = (to: Target | undefined) =>
  to?.kind === "remote" ? to.id : "";

type Place = Omit<Aim, "from">;

export interface Places {
  all: Place[];
  /** The key of the one that is chosen, and what the row makes of it. */
  chosen: string;
  /** Not there where the app is connected to a server that is registered no more, or that this
   * version of CPersona+ cannot read, until the user chooses another place. */
  aim?: Aim;
  /** That server, by its id and what it is called then, else null. */
  gone: { id: string; name: string } | null;
}

/** Why an AI app gets no memory from a server that is registered. Where the store of secrets
 * did not say whether the user is signed in, that is not known. */
export function unfit({ signed_in, kept }: Remote): Reason | undefined {
  if (signed_in === "signed_out" || signed_in === "expired") return "sign_in";
  return kept === "session" ? "session_only" : undefined;
}

/** A row's note with what is wrong with the server its app is connected to, and the places
 * the app can be connected to; null where there is none to choose. `picked` is the key of the
 * one the user chose, and `unread` has the ids of the servers that are registered and cannot
 * be read. */
export function atPlace(
  c: Conn,
  plain: Note,
  servers: Remote[] | null,
  picked: string | undefined,
  unread: string[] = [],
): { note: Note; places: Places | null } {
  const uses = connected(c) ? plain.uses : null;
  const now = uses?.kind === "remote" ? uses.id : "";
  if (!servers) return { note: plain, places: null };
  const all: Place[] = [
    { to: { kind: "local" }, name: WORDS.apps.here },
    ...servers.map((server) => ({
      to: { kind: "remote" as const, id: server.id },
      name: nameOf(server, servers),
      unfit: unfit(server),
    })),
  ];
  const at = (key: string | undefined) =>
    all.find((place) => placeKey(place.to) === key);
  const there = at(now);
  // Of one that cannot be read it is not known that anything is wrong.
  const isUnread = !there && unread.includes(now);
  const gone = isUnread ? WORDS.apps.unread : WORDS.apps.gone;
  const note = {
    ...plain,
    server: there || isUnread ? there?.unfit : ("gone" as const),
    unread: isUnread,
  };
  if (!servers.length || c.state === "miss") return { note, places: null };
  const aim = at(picked) ?? there;
  const moves = connected(c) && !!aim && aim !== there;
  return {
    note,
    places: {
      all,
      chosen: aim ? placeKey(aim.to) : now,
      aim: moves ? { ...aim, from: there?.name ?? gone } : aim,
      gone: there ? null : { id: now, name: gone },
    },
  };
}
