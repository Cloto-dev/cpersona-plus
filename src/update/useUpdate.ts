// The app's own update for the screens: one for the page, so that the rail, the settings and the
// field a memory is written in show the same.
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { inApp } from "../platform";
import { commands } from "./commands";
import { controller, type Known, NOTHING } from "./controller";

export type Update = Known &
  Pick<
    ReturnType<typeof controller>,
    "look" | "again" | "check" | "press" | "auto"
  >;

/** Null in a browser. */
export const UpdateOf = createContext<Update | null>(null);
export const useUpdate = () => useContext(UpdateOf);

/** Whether the app is being replaced now: it then starts again, and what is begun is lost. */
export const useReplaced = () => useUpdate()?.now?.stage.kind === "installing";

/** `onMenu` is called when the update is asked for in the icon's menu. */
export function useUpdates(onMenu: () => void): Update | null {
  const [updates] = useState(() => (inApp ? controller(commands) : null));
  const known = useSyncExternalStore(
    updates ? updates.on : () => () => {},
    updates ? updates.get : () => NOTHING,
  );
  const menu = useRef(onMenu);
  menu.current = onMenu;
  useEffect(() => updates?.start(() => menu.current()), [updates]);
  return updates && { ...known, ...updates };
}
