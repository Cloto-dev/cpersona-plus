// The connections view's side list below its filters: the registered servers, each with how
// it stands, and the way to add one.
import { inApp } from "../platform";
import {
  CONNECTION_FILTERS,
  type ConnectionPlace,
  type SideEntries,
} from "../screens";
import { W } from "../words";
import type { Remote } from "./api";
import type { Known } from "./known";
import { isWrong, nameOf, standing } from "./standing";
import "./remotes.css";

/** The servers as far as they are known; null while they are not. */
export const listOf = (known: Known): Remote[] | null =>
  known.state === "ready" ? known.list : null;

/** The place of a server. */
export const serverPlace = (id: string) => id as `r_${string}`;

/** The server a place is of; null for the others, and where it is registered no more. */
export const serverAt = (place: ConnectionPlace, known: Known) =>
  listOf(known)?.find(({ id }) => id === place) ?? null;

const SERVER = (
  <>
    <rect x="3" y="3.5" width="14" height="5.5" rx="1.5" />
    <rect x="3" y="11" width="14" height="5.5" rx="1.5" />
    <path d="M6.5 6.25h.01M6.5 13.75h.01" />
  </>
);

/** The side list, whose servers only the app has. */
export function connectionEntries(known: Known): SideEntries<ConnectionPlace> {
  if (!inApp) return CONNECTION_FILTERS;
  const all = listOf(known) ?? [];
  const lost = known.state === "failed";
  return [
    ...CONNECTION_FILTERS,
    { heading: lost ? W.remotes.side.serversLost : W.remotes.side.servers },
    ...all.map((server) => ({
      id: serverPlace(server.id),
      label: nameOf(server, all),
      icon: SERVER,
    })),
    {
      id: "add",
      label: W.remotes.side.add,
      icon: <path d="M10 4v12M4 10h12" />,
    },
  ];
}

/** A server's state: its mark, and in a word what it says. */
export function ServerState({ server }: { server: Remote }) {
  const now = standing(server);
  const mark = isWrong(now) && now !== "session" ? "rs-w" : now;
  return (
    <>
      <span className={`mk ${mark === "signed_out" ? "stopped" : mark}`} />
      <span className="rs-st">{W.remotes.standing[now]}</span>
    </>
  );
}
