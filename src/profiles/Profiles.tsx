// The profile screen: the agents that have kept memories, the most first, each with
// its mark and the picker that changes it, as the design prototype shows them. The
// graph view's agent card sends the user here with that agent, which is marked for
// a moment and given the focus.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  getIcon,
  iconsVersion,
  onIcons,
  pictureFromFile,
  setIcon,
} from "../agentIconStore";
import { choiceIcon, PICTURE_TYPES } from "../agentIcons";
import { AgentMark } from "../agentMark";
import type { Overview } from "../api";
import { Nothing } from "../Nothing";
import { W } from "../words";
import {
  iconChoices,
  type Notes,
  noteOf,
  pictureError,
  profileRows,
  withNote,
} from "./data";
import "./profiles.css";

const WORDS = W.profiles;

/** How long the agent the graph sent us to stays marked. */
const HIT_MS = 1600;

const PICTURE_SIGN = (
  <span className="ag-ph" aria-hidden="true">
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      width="13"
      height="13"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
    >
      <rect x="3" y="4" width="14" height="12" rx="2" />
      <circle cx="7.5" cy="8.5" r="1.4" />
      <path d="M4.5 15l4-4 3 3 2-2 3 3" />
    </svg>
  </span>
);

function IconPicker({
  agent,
  note,
  onChoose,
}: {
  agent: string;
  /** The error the last picture gave, or "". */
  note: string;
  onChoose: (value: string, button: HTMLButtonElement) => void;
}) {
  return (
    <>
      <div className="ag-lb">{WORDS.icon}</div>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset brings its own border, padding and minimum width; the prototype's group is a div */}
      <div
        className="ag-pick"
        role="group"
        aria-label={WORDS.icon}
        data-ag={agent}
      >
        {iconChoices(getIcon(agent)).map((c) => (
          <button
            type="button"
            key={c.value}
            className={c.value === "auto" ? "ag-opt ag-auto" : "ag-opt"}
            data-icv={c.value}
            aria-pressed={c.pressed}
            aria-label={c.label}
            title={c.label}
            onClick={(e) => onChoose(c.value, e.currentTarget)}
          >
            {c.value === "auto" ? (
              WORDS.auto
            ) : c.shows ? (
              <AgentMark
                agent={agent}
                px={22}
                icon={c.value === "img" ? undefined : c.shows}
              />
            ) : (
              PICTURE_SIGN
            )}
          </button>
        ))}
      </div>
      <p
        className={note ? "ag-note err" : "ag-note"}
        role="status"
        data-ag={agent}
      >
        {note}
      </p>
    </>
  );
}

export function Profiles({
  agents,
  focus,
  onFocusTaken,
}: {
  agents: Overview["agents"];
  /** The agent the graph view's card sent us to, if any. */
  focus: string | null;
  onFocusTaken: () => void;
}) {
  useSyncExternalStore(onIcons, iconsVersion);
  const rows = profileRows(agents);
  const [notes, setNotes] = useState<Notes>(() => new Map());
  const [hit, setHit] = useState(focus);
  const main = useRef<HTMLElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const pending = useRef<string | null>(null);
  const taken = useRef(onFocusTaken);
  taken.current = onFocusTaken;

  const say = (agent: string, msg: string) =>
    setNotes((n) => withNote(n, agent, msg));

  useEffect(() => {
    if (!hit) return;
    taken.current();
    const row = [
      ...(main.current?.querySelectorAll<HTMLElement>(".pf-row") ?? []),
    ].find((r) => r.dataset.ag === hit);
    if (row) {
      row.scrollIntoView({ block: "nearest" });
      const b =
        row.querySelector<HTMLElement>('.ag-opt[aria-pressed="true"]') ??
        row.querySelector<HTMLElement>(".ag-opt");
      if (b && !main.current?.contains(document.activeElement))
        b.focus({ preventScroll: true });
    }
    const t = setTimeout(() => setHit(null), HIT_MS);
    return () => clearTimeout(t);
  }, [hit]);

  const choose = (agent: string, value: string, button: HTMLButtonElement) => {
    if (value === "img") {
      pending.current = agent;
      file.current?.click();
      return;
    }
    setIcon(agent, choiceIcon(value, getIcon(agent)));
    say(agent, "");
    // As the prototype does: the focus stays on the choice just made, also where
    // a click does not move the focus to the button.
    button.focus({ preventScroll: true });
  };

  const onFile = async () => {
    const input = file.current;
    const f = input?.files?.[0];
    const agent = pending.current;
    pending.current = null;
    if (input && f && agent) {
      try {
        setIcon(agent, { kind: "img", src: await pictureFromFile(f) });
        say(agent, "");
      } catch (e) {
        say(agent, pictureError(e instanceof Error ? e.message : ""));
      }
    }
    if (input) input.value = "";
  };

  return (
    <main data-prof="" ref={main}>
      <div>
        <h1>{W.shell.screens.profiles}</h1>
        <p className="sub pf-sub">
          <span>{WORDS.agents(rows.length)}</span>
          <span>{WORDS.pictures}</span>
        </p>
      </div>
      <div className="box pf-list">
        {!rows.length && <Nothing line={WORDS.none} />}
        {rows.map((r) => (
          <section
            className={r.agent === hit ? "pf-row pf-hit" : "pf-row"}
            data-ag={r.agent}
            key={r.agent}
          >
            <AgentMark agent={r.agent} px={40} />
            <div>
              <h2>{r.agent}</h2>
              <p className="mt">
                <span>{WORDS.memories(r.count)}</span>
                {r.latest !== null && <span>{WORDS.latest(r.latest)}</span>}
              </p>
            </div>
            <div className="pf-icon">
              <IconPicker
                agent={r.agent}
                note={noteOf(notes, r.agent)}
                onChoose={(v, b) => choose(r.agent, v, b)}
              />
            </div>
          </section>
        ))}
      </div>
      <input
        type="file"
        accept={PICTURE_TYPES.join(",")}
        hidden
        ref={file}
        onChange={onFile}
      />
    </main>
  );
}
