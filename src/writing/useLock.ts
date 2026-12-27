// The lock of one memory, which the rows of a list and the memory's own page each show.
import { useRef, useState, useSyncExternalStore } from "react";
import { asUnwritten, setLock, type Unwritten } from "./commands";
import { hearTurns, lastTurn, type Turn, turned, turnOf } from "./turns";

/** What was read of a memory. */
export interface Lockable {
  id: number;
  agent_id: string;
  locked: boolean;
}

interface Failed {
  store: string;
  id: number;
  /** The last turn before it, as one that was done since makes it a thing of the past. */
  after: Turn | undefined;
  /** What it was to be. */
  to: boolean;
  why: Unwritten;
}

/** `store` is null where nothing can be written. */
export function useLock(store: string | null, of: Lockable) {
  const last = useSyncExternalStore(hearTurns, () =>
    store === null ? undefined : lastTurn(store, of.id),
  );
  const [failed, setFailed] = useState<Failed | null>(null);
  const working = useRef(false);
  const turn = store === null ? undefined : turnOf(store, of);
  const locked = turn?.locked ?? of.locked;
  const its =
    failed?.store === store && failed.id === of.id && failed.after === last;
  return {
    locked,
    failed: its ? failed : null,
    async turn() {
      if (store === null || working.current) return;
      working.current = true;
      setFailed(null);
      const { id } = of;
      try {
        await setLock(store, of.agent_id, id, !locked);
        turned(store, id, !locked);
      } catch (error) {
        const why = asUnwritten(error);
        setFailed({ store, id, after: last, to: !locked, why });
      }
      working.current = false;
    },
  };
}
