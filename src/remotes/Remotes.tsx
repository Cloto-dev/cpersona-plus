// The connections view's main pane for a place of the remote servers: the screen of one, or
// the one that adds one.
import { useEffect } from "react";
import type { Filter } from "../connections/apps";
import { Loading } from "../Loading";
import { again, Nothing } from "../Nothing";
import { inApp } from "../platform";
import type { ConnectionPlace } from "../screens";
import { W } from "../words";
import { Add } from "./Add";
import { type Known, known, useRemotes } from "./known";
import { Failure } from "./parts";
import { Server } from "./Server";
import { serverAt, serverPlace } from "./side";
import { nameOf } from "./standing";

/** The registered servers, asked for again each time the view opens (`open` turns true) and
 * as the user comes back to the app, which is how a sign-in in the browser ends. No server
 * is reached for that. */
export function useServers(open: boolean): Known {
  const list = useRemotes();
  useEffect(() => {
    if (!inApp || !open) return;
    known.renew();
    window.addEventListener("focus", known.renew);
    return () => window.removeEventListener("focus", known.renew);
  }, [open]);
  return list;
}

export const isFilter = (place: ConnectionPlace): place is Filter =>
  place === "all" || place === "on" || place === "off";

/** What is shown for the place that was chosen: for a server that is registered no more, the
 * AI apps, as those that used it are what the user goes on with. */
export function shownPlace(
  place: ConnectionPlace,
  list: Known,
): ConnectionPlace {
  const there = isFilter(place) || place === "add" || serverAt(place, list);
  return there || list.state !== "ready" ? place : "all";
}

export function Remotes({
  place,
  list,
  onPlace,
  onMemory,
}: {
  place: Exclude<ConnectionPlace, Filter>;
  list: Known;
  onPlace: (place: ConnectionPlace) => void;
  onMemory: () => void;
}) {
  // What AI apps use a server can have been changed on the screen before.
  // biome-ignore lint/correctness/useExhaustiveDependencies: for each place anew
  useEffect(() => void known.renew(), [place]);
  if (list.state === "loading")
    return (
      <Loading title={W.remotes.side.servers} what={W.remotes.server.loading} />
    );
  if (list.state === "failed")
    return (
      <main>
        <h1>{W.remotes.side.servers}</h1>
        <div className="box">
          <Nothing
            line={W.remotes.server.lost}
            failed
            help={again("b-rs-again", known.renew)}
          />
        </div>
        {list.error.kind === "list_unusable" && <Failure error={list.error} />}
      </main>
    );
  if (place === "add")
    return (
      <Add
        onOpen={(id) => onPlace(serverPlace(id))}
        onLeave={() => onPlace("all")}
      />
    );
  const server = serverAt(place, list);
  return (
    server && (
      <Server
        // Made anew for each, so none shows what was said of another.
        key={place}
        server={server}
        name={nameOf(server, list.list)}
        onMemory={onMemory}
      />
    )
  );
}
