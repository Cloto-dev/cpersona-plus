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
  reloaded,
} from "../lang";
import { W } from "../words";
import { Group, Row } from "./Row";

const SAYS = W.settings.language;

/** Whether the keyboard is still to go back to the list, in a window that it loaded again. */
let returns = reloaded();

export function Language() {
  // null until the app has said what was chosen.
  const [choice, setChoice] = useState<Choice | null>(null);
  const [failed, setFailed] = useState(false);
  /** How often one was chosen. Only the answer to the last choice counts. */
  const times = useRef(0);
  const list = useRef<HTMLSelectElement>(null);
  const shows = choice !== null;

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

  // The page before had it there, and who moves by the keys would have to begin at the top.
  useEffect(() => {
    if (!shows || !returns) return;
    returns = false;
    list.current?.focus();
  }, [shows]);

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
            ref={list}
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
