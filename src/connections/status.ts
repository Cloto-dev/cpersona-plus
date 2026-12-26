// What the app finds about the AI apps on this computer, and the changes it makes to
// their settings. Only the desktop app can do either (a page in a browser cannot reach
// another app's settings), so outside it nothing is asked.
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import type { Target } from "../api";
import { inApp } from "../platform";
import type { AppId, AppStatus, Plan, Seen, Way } from "./apps";
import { connectionBoard, type Known } from "./board";

export type Found =
  | { state: "outside" }
  | Extract<Known, { state: "loading" }>
  | (Extract<Known, { state: "failed" }> & {
      /** Reads the settings again, from the start. */
      again: () => void;
    })
  | (Extract<Known, { state: "ready" }> & {
      /** Changes one app's settings; a switch, as the plan shown says. `to`: the CPersona
       * the app is to use, where the user chose one. */
      set: (id: AppId, dir: Way, to?: Target) => void;
      /** Reads the settings again. */
      look: () => Promise<void>;
      /** Shows what switching one app does, for the user to agree to. */
      ask: (id: AppId) => void;
      /** Takes that away again. */
      cancel: (id: AppId) => void;
    });

const COMMANDS: Record<Way, string> = {
  on: "connect_app",
  off: "disconnect_app",
  switch: "switch_app",
  undo: "undo_switch",
};

/** Has the app change one AI app's settings, and ends when it did or could not. Connecting
 * is told which plugin the row showed and the CPersona the user chose, where they did, and a
 * switch the plan the user agreed to. */
export const change = (id: AppId, dir: Way, seen: Seen = {}) =>
  invoke(COMMANDS[dir], {
    id,
    ...(dir === "on" && {
      plugin: seen.plugin,
      ...(seen.to && { to: seen.to }),
    }),
    ...(dir === "switch" && { plan: seen.plan }),
  });

/** Looks again each time the screen is shown (`shown` turns true), and when the setup, which
 * can go on behind it, comes to another stage (`stage`): it connects AI apps too. */
export function useConnections(shown: boolean, stage: string): Found {
  const [known, setKnown] = useState<Known>({ state: "loading" });
  const [board] = useState(() =>
    connectionBoard(
      () => invoke<AppStatus[]>("connections_status"),
      change,
      setKnown,
      (id) => invoke<Plan>("plan_switch", { id }),
    ),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: `stage` only has it look again
  useEffect(() => {
    if (!inApp || !shown) return;
    board.read();
    return board.leave;
  }, [shown, stage, board]);
  if (!inApp) return { state: "outside" };
  switch (known.state) {
    case "loading":
      return known;
    case "failed":
      return {
        ...known,
        again: () => {
          setKnown({ state: "loading" });
          board.read();
        },
      };
    case "ready":
      return {
        ...known,
        set: board.set,
        look: board.read,
        ask: board.ask,
        cancel: board.cancel,
      };
  }
}
