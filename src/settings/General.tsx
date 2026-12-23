// The settings screen's "general" section: whether the app starts at login and
// whether it shows its icon. Both are the desktop app's, so a browser is offered
// neither.
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { inApp, onMac } from "../platform";
import {
  type GeneralSettings,
  iconPlace,
  type Setting,
  switchRows,
} from "./switches";

export function General() {
  // null until the app has answered, and while it cannot.
  const [now, setNow] = useState<GeneralSettings | null>(null);
  // The switch whose last change did not take hold.
  const [failed, setFailed] = useState<Setting | null>(null);
  // Counts the changes asked for, so an answer from before one is not shown after it.
  const changes = useRef(0);
  const changing = useRef(false);

  useEffect(() => {
    if (!inApp) return;
    let live = true;
    const read = () => {
      const before = changes.current;
      invoke<GeneralSettings>("general").then(
        (answer) => live && changes.current === before && setNow(answer),
        () => {},
      );
    };
    read();
    // The system's own settings can remove the app from what starts at login.
    window.addEventListener("focus", read);
    return () => {
      live = false;
      window.removeEventListener("focus", read);
    };
  }, []);

  function change(setting: Setting, on: boolean) {
    if (changing.current) return;
    changing.current = true;
    changes.current += 1;
    setFailed(null);
    invoke<GeneralSettings>("general_set", { setting, on })
      .then(
        (answer) => {
          setNow(answer);
          if (answer[setting] !== on) setFailed(setting);
        },
        () => setFailed(setting),
      )
      .finally(() => {
        changing.current = false;
      });
  }

  if (!now) return null;
  return (
    <div className="box">
      {switchRows(now, iconPlace(onMac)).map((row) => (
        <div className="srow" key={row.setting}>
          <div className="f1">
            <div>{row.title}</div>
            <div className="d">{row.description}</div>
            {failed === row.setting && (
              <div className="d w" role="alert">
                設定を変更できませんでした。
              </div>
            )}
          </div>
          <button
            type="button"
            className="sw"
            role="switch"
            id={row.id}
            aria-checked={row.on}
            aria-label={row.title}
            disabled={row.disabled}
            onClick={() => change(row.setting, !row.on)}
          >
            <i />
          </button>
        </div>
      ))}
    </div>
  );
}
