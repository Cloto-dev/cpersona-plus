// What the app finds about the AI apps on this computer. Only the desktop app
// can look (a page in a browser cannot read another app's settings), so outside
// it nothing is asked.
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { inApp } from "../platform";
import { type AppStatus, type Conn, connsOf } from "./apps";

export type Found =
  | { state: "outside" }
  | { state: "loading" }
  | { state: "ready"; conns: Conn[] }
  | { state: "failed" };

/** Looks again each time the screen is shown (`shown` turns true). */
export function useConnections(shown: boolean): Found {
  const [found, setFound] = useState<Found>(
    inApp ? { state: "loading" } : { state: "outside" },
  );
  useEffect(() => {
    if (!inApp || !shown) return;
    let current = true;
    invoke<AppStatus[]>("connections_status").then(
      (list) => current && setFound({ state: "ready", conns: connsOf(list) }),
      () => current && setFound({ state: "failed" }),
    );
    return () => {
      current = false;
    };
  }, [shown]);
  return found;
}
