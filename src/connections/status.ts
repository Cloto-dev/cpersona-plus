// What the app finds about the AI apps on this computer, and the changes it makes to
// their settings. Only the desktop app can do either (a page in a browser cannot reach
// another app's settings), so outside it nothing is asked.
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { inApp } from "../platform";
import type { AppId, AppStatus, Plugin, Way } from "./apps";
import { connectionBoard, type Known } from "./board";

export type Found =
  | { state: "outside" }
  | Exclude<Known, { state: "ready" }>
  | (Extract<Known, { state: "ready" }> & {
      /** Connects or disconnects one app. */
      set: (id: AppId, dir: Way) => void;
      /** Reads the settings again. */
      look: () => Promise<void>;
    });

/** Has the app change one AI app's settings, and ends when it did or could not.
 * Connecting is told which plugin the row showed. */
export const change = (id: AppId, dir: Way, plugin?: Plugin | null) =>
  dir === "on"
    ? invoke("connect_app", { id, plugin })
    : invoke("disconnect_app", { id });

/** Looks again each time the screen is shown (`shown` turns true). */
export function useConnections(shown: boolean): Found {
  const [known, setKnown] = useState<Known>({ state: "loading" });
  const [board] = useState(() =>
    connectionBoard(
      () => invoke<AppStatus[]>("connections_status"),
      change,
      setKnown,
    ),
  );
  useEffect(() => {
    if (!inApp || !shown) return;
    board.read();
    return board.leave;
  }, [shown, board]);
  if (!inApp) return { state: "outside" };
  return known.state === "ready"
    ? { ...known, set: board.set, look: board.read }
    : known;
}
