// The lock of one memory, which the rows of a list and the memory's own page each show.
import { useEffect, useReducer, useRef, useState } from "react";
import { asUnwritten, setLock, type Unwritten } from "./commands";

/** What was read of a memory. Reading it again gives another one. */
export interface Lockable {
  id: number;
  agent_id: string;
  locked: boolean;
}

/** The locks that were turned since the memory was read: of what was read, so that they end
 * with it and what is read next is taken as it is. */
const turned = new WeakMap<Lockable, boolean>();
/** All that show a lock now, who are told when one is turned at any of them. */
const showing = new Set<(store: string, id: number, locked: boolean) => void>();

/** `store` is null where nothing can be written. */
export function useLock(store: string | null, of: Lockable) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [failed, setFailed] = useState<{
    of: Lockable;
    /** What it was to be. */
    to: boolean;
    why: Unwritten;
  } | null>(null);
  const working = useRef(false);
  const locked = turned.get(of) ?? of.locked;

  useEffect(() => {
    const hear = (its: string, id: number, now: boolean) => {
      if (its !== store || id !== of.id) return;
      turned.set(of, now);
      setFailed(null);
      redraw();
    };
    showing.add(hear);
    return () => {
      showing.delete(hear);
    };
  }, [store, of]);

  return {
    locked,
    failed: failed?.of === of ? failed : null,
    async turn() {
      if (store === null || working.current) return;
      working.current = true;
      setFailed(null);
      try {
        await setLock(store, of.agent_id, of.id, !locked);
        for (const hear of showing) hear(store, of.id, !locked);
      } catch (error) {
        setFailed({ of, to: !locked, why: asUnwritten(error) });
      }
      working.current = false;
    },
  };
}
