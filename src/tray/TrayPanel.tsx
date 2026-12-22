// The panel at the app's icon in the menu bar or the tray, as the design prototype
// draws it. It reads only when it opens: whether the store's service runs, from proofs
// that are not use, and then the number of memories, one read from a service that runs.
// Pausing, stopping, starting and updating the service are not here yet, and so have no
// line, and neither has the number of connected AI apps: it counts the apps of every
// store, and the panel is about one.
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { type Stores, SWORD } from "../process/data";
import { useShown } from "../useShown";
import { type Panel, panel, UNREAD } from "./data";
import "./tray.css";

const act = (action: "open" | "quit" | "dismiss") =>
  invoke("tray_act", { action });

/** The panel's window is hidden and used again, so what it said last goes with it. */
export function TrayPanel() {
  const shown = useShown();
  return shown ? <Card above={shown === "above"} /> : null;
}

function Card({ above }: { above: boolean }) {
  const said = usePanel();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") act("dismiss");
    };
    // The window is larger than the card, by the card's shadow.
    const onDown = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest("#pop"))
        act("dismiss");
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, []);

  return (
    <div id="pop" className={above ? "above" : undefined}>
      <div className="card">
        <div className="pp">
          <div className="hd">
            <b>CPersona+</b>
            {said.state && (
              <span className="st">
                <span className={`mk ${said.state} svc`} />
                {SWORD[said.state]}
              </span>
            )}
          </div>
          {said.path === null ? (
            <p className="nosvc">CPersonaサービスに接続できません</p>
          ) : (
            <div className="kv2">
              <span className="k2">記録先</span>
              <span className="mono2 ell">{said.path}</span>
              {said.memories !== null && (
                <>
                  <span className="k2">記憶</span>
                  <span>{said.memories}</span>
                </>
              )}
            </div>
          )}
        </div>
        <div className="grp">
          <button
            type="button"
            className="mitem"
            id="m-open"
            onClick={() => act("open")}
          >
            管理画面を開く
          </button>
        </div>
        <div className="grp">
          <button
            type="button"
            className="mitem"
            id="m-quit"
            onClick={() => act("quit")}
          >
            <span>CPersona+を終了</span>
            <span className="s2">
              CPersona+を終了しても、AIアプリから記憶を使用できます。
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

function usePanel(): Panel {
  const [said, setSaid] = useState(UNREAD);
  useEffect(() => {
    let live = true;
    const look = async (memories: boolean) => {
      const found = await invoke<Stores>("services", { memories });
      if (live) setSaid(panel(found, memories));
      return found;
    };
    // The state first, as a busy service can take long to count.
    look(false)
      .then(
        async (found) => {
          if (live && found.reading) await look(true);
        },
        () => {
          if (live) setSaid(panel(NOTHING, true));
        },
      )
      // Without the count the panel still has what the first answer said.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return said;
}

/** What is known when the services cannot be looked for at all. */
const NOTHING: Stores = { home: "", stores: [], reading: null, memories: null };
