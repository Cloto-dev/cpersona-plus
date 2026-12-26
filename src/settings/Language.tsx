// The settings' row for the language of the app. The screens hold what they say, so a change
// loads the window again, which then comes back to this row.
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { Line } from "../icons";
import {
  type Choice,
  LANGS,
  type Lang,
  type Language as Languages,
  lang,
  reload,
} from "../lang";
import { W } from "../words";
import { Group, Row } from "./Row";

const SAYS = W.settings.language;

export function Language() {
  // null until the app has said what was chosen.
  const [choice, setChoice] = useState<Choice | null>(null);
  const [failed, setFailed] = useState(false);
  /** How often one was chosen. Only the answer to the last choice counts. */
  const times = useRef(0);

  useEffect(() => {
    let live = true;
    invoke<Languages>("language").then(
      (answer) => live && setChoice(answer.choice),
      // The row still lets a language be chosen.
      () => live && setChoice(lang()),
    );
    return () => {
      live = false;
    };
  }, []);

  function choose(to: Choice) {
    const before = choice;
    times.current += 1;
    const mine = times.current;
    setChoice(to);
    setFailed(false);
    invoke<Languages>("language_set", { choice: to }).then(
      (answer) => {
        if (mine !== times.current) return;
        setChoice(answer.choice);
        setFailed(answer.choice !== to);
        if (answer.now !== lang()) reload();
      },
      () => {
        if (mine !== times.current) return;
        setChoice(before);
        setFailed(true);
      },
    );
  }

  if (!choice) return null;
  return (
    <Group title={SAYS.title}>
      <Row name={SAYS.name} failed={failed}>
        <span className="rs-sel">
          <select
            id="s-lang"
            aria-label={SAYS.name}
            value={choice}
            onChange={(e) => choose(e.target.value as Choice)}
          >
            <option value="system">{SAYS.system}</option>
            {(Object.keys(LANGS) as Lang[]).map((one) => (
              <option key={one} value={one} lang={one}>
                {LANGS[one]}
              </option>
            ))}
          </select>
          <Line d="M3.5 6 8 10.5 12.5 6" px={12} />
        </span>
      </Row>
    </Group>
  );
}
