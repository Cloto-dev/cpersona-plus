// The page's one setup, and how the app's window follows it. The run lives here and
// not in a component, so it goes on while its screens are not drawn.
import { useEffect, useSyncExternalStore } from "react";
import { inApp } from "../platform";
import { commands } from "./commands";
import { controller, type Keep } from "./controller";
import { initial, readKept, type Setup, type SetupEvent } from "./machine";

const KEY = "cpp-setup";

// Kept in the app's own web storage, on this computer only.
const keep: Keep = {
  read: () => {
    try {
      return readKept(localStorage.getItem(KEY));
    } catch {
      return null;
    }
  },
  write: (kept) => {
    try {
      if (kept) localStorage.setItem(KEY, JSON.stringify(kept));
      else localStorage.removeItem(KEY);
    } catch {
      // Not remembered: the setup stays as it is until the app ends.
    }
  },
};

const setup = inApp ? controller(commands, keep) : null;
const none = initial(null);

export function useSetup(shown: boolean): {
  state: Setup;
  send: (event: SetupEvent) => void;
} {
  const state = useSyncExternalStore(
    setup ? setup.on : () => () => {},
    setup ? setup.get : () => none,
  );
  useEffect(() => {
    if (shown) setup?.shown();
  }, [shown]);
  return { state, send: (event) => setup?.send(event) };
}
