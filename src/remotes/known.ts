// The servers registered on this computer, as every screen has them: one list for all, asked
// for when the first screen wants it, and again after each change. Asking reads what the app
// keeps and reaches no server.
import { useEffect, useSyncExternalStore } from "react";
import { inApp } from "../platform";
import {
  asRemoteError,
  type Listed,
  type Remote,
  type RemoteError,
  remotes,
} from "./api";

export type Known =
  | { state: "loading" }
  | { state: "failed"; error: RemoteError }
  | {
      state: "ready";
      list: Remote[];
      /** As `Listed.unread`. */
      unread: string[];
    };

/** The list and what hears of its changes. `ask` is the app's own, or a test's. */
export function knownRemotes(ask: () => Promise<Listed>) {
  let known: Known = { state: "loading" };
  let turn = 0;
  const heard = new Set<() => void>();
  const tell = (next: Known) => {
    known = next;
    for (const hear of heard) hear();
  };
  return {
    now: () => known,
    follow: (hear: () => void) => {
      heard.add(hear);
      return () => {
        heard.delete(hear);
      };
    },
    /** Asks again. What was known stays until the answer; of two asked at once the later
     * one tells. */
    renew: async () => {
      const mine = ++turn;
      const next = await ask().then(
        ({ servers, unread }): Known => ({
          state: "ready",
          list: servers,
          unread,
        }),
        (e): Known => ({ state: "failed", error: asRemoteError(e) }),
      );
      if (mine === turn) tell(next);
    },
  };
}

// A browser has no servers registered, and nothing to ask.
export const known = knownRemotes(
  inApp ? remotes.list : () => Promise.resolve({ servers: [], unread: [] }),
);

/** The ids of the servers that are registered and cannot be read. */
export const unreadOf = (known: Known): string[] =>
  known.state === "ready" ? known.unread : [];

/** The registered servers, for a screen. */
export function useRemotes(): Known {
  const list = useSyncExternalStore(known.follow, known.now);
  const asked = list.state !== "loading";
  useEffect(() => {
    if (!asked) known.renew();
  }, [asked]);
  return list;
}
