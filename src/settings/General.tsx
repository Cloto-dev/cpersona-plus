// The settings screen's "general" section: whether the app starts at
// login and whether it shows its icon. Both are the desktop app's, so a browser is
// offered neither.
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { again, Nothing } from "../Nothing";
import { inApp, onMac } from "../platform";
import { useSlow } from "../useSlow";
import { W } from "../words";
import { Group, Row, Switch } from "./Row";
import {
  type GeneralSettings,
  iconPlace,
  type Setting,
  switchRows,
} from "./switches";

export function General() {
  // null until the app has answered.
  const [now, setNow] = useState<GeneralSettings | null>(null);
  // Whether the last read failed, or is being made again after one that did.
  const [lost, setLost] = useState<boolean | "asking">(false);
  // The switch whose last change did not take hold.
  const [failed, setFailed] = useState<Setting | null>(null);
  // Counts the changes asked for, so an answer from before one is not shown after it.
  const changes = useRef(0);
  const changing = useRef(false);
  // Without an answer the section would be only its heading.
  const slow = useSlow();
  const live = useRef(true);

  const read = useCallback(() => {
    const before = changes.current;
    invoke<GeneralSettings>("general").then(
      (answer) => {
        if (!live.current || changes.current !== before) return;
        setNow(answer);
        setLost(false);
      },
      () => live.current && setLost(true),
    );
  }, []);
  useEffect(() => {
    if (!inApp) return;
    live.current = true;
    read();
    // The system's own settings can remove the app from what starts at login.
    window.addEventListener("focus", read);
    return () => {
      live.current = false;
      window.removeEventListener("focus", read);
    };
  }, [read]);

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

  // What was read before stands when it cannot be read again.
  if (!now)
    return lost || slow ? (
      <Group title={W.settings.general.start}>
        <Nothing
          line={W.settings.general.startLost}
          failed
          busy={lost !== true}
          help={
            lost
              ? again("b-general-again", () => {
                  setLost("asking");
                  read();
                })
              : undefined
          }
        />
      </Group>
    ) : null;
  return (
    <Group title={W.settings.general.start}>
      {switchRows(now, iconPlace(onMac)).map((row) => (
        <Row
          key={row.setting}
          name={row.title}
          line={row.line}
          warn={row.warn}
          failed={failed === row.setting}
        >
          <Switch
            id={row.id}
            label={row.title}
            on={row.on}
            disabled={row.disabled}
            onPress={() => change(row.setting, !row.on)}
          />
        </Row>
      ))}
    </Group>
  );
}
