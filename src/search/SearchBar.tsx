// The search bar, floating near the bottom of the window as in the design prototype:
// the query, where its results go and how many there are, and the best few.
import { useEffect, useRef, useState } from "react";
import { AgentMark } from "../agentMark";
import { ReturnIcon } from "../icons";
import { W } from "../words";
import { type Hit, PAUSE } from "./search";
import "./search.css";

/** The service refuses a longer query. */
const LONGEST = 500;
/** How long the bar takes to fade out before it is hidden, in milliseconds. */
const FADE = 170;

export function SearchBar(props: {
  open: boolean;
  /** Counts the requests to open the bar: one made while it is open takes the input
   * back to the query applied and selects it, as opening does. */
  opened: number;
  /** The query applied: the input shows it each time the bar opens. */
  query: string;
  count: string;
  top: Hit[];
  sel: number;
  onApply: (typed: string) => void;
  onEnter: (typed: string) => void;
  onMove: (down: boolean) => void;
  onPick: (index: number) => void;
  onClose: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const query = useRef(props.query);
  query.current = props.query;
  // Shown from opening until it has faded out after closing; it fades in a frame
  // after it is shown.
  const [visible, setVisible] = useState(props.open);
  const [on, setOn] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: props.opened counts the requests to open, so one made while open focuses the input again.
  useEffect(() => {
    if (!props.open) {
      setOn(false);
      const t = setTimeout(() => setVisible(false), FADE);
      return () => clearTimeout(t);
    }
    setVisible(true);
    const i = input.current;
    if (i) {
      i.value = query.current;
      i.focus();
      i.select();
    }
    const f = requestAnimationFrame(() => setOn(true));
    return () => cancelAnimationFrame(f);
  }, [props.open, props.opened]);
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <div
      id="fs"
      role="dialog"
      aria-label={W.search.bar}
      hidden={!props.open && !visible}
      className={on && props.open ? "on" : undefined}
    >
      <div className="fsr" id="fsr" role="listbox" aria-label={W.search.best}>
        {props.top.map((t, i) => (
          <button
            type="button"
            className="fsrow"
            role="option"
            data-i={i}
            aria-selected={i === props.sel}
            key={t.key}
            onClick={() => props.onPick(i)}
          >
            <AgentMark agent={t.agent} px={16} />
            <span className="tx">{t.text}</span>
            <span className="ag">{t.agent}</span>
          </button>
        ))}
      </div>
      <div className="fsi">
        <svg className="fsl" viewBox="0 0 64 64" aria-hidden="true">
          <path
            d="M46.25 20.7A16 16 0 1 0 46.25 43.3"
            fill="none"
            stroke="currentColor"
            strokeWidth="7"
          />
        </svg>
        <input
          id="fsq"
          type="text"
          placeholder={W.search.ask}
          aria-label={W.search.ask}
          autoComplete="off"
          maxLength={LONGEST}
          ref={input}
          onInput={(e) => {
            const typed = e.currentTarget.value;
            clearTimeout(timer.current);
            // What the input holds when the pause ends, as the bar may have been
            // opened again in the meantime.
            timer.current = setTimeout(
              () => props.onApply(input.current?.value ?? typed),
              PAUSE,
            );
          }}
          onKeyDown={(e) => {
            // Enter that ends the composition of a word (as in Japanese input) is not a search.
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Escape") {
              e.preventDefault();
              props.onClose();
              return;
            }
            if (
              (e.key === "ArrowDown" || e.key === "ArrowUp") &&
              props.top.length
            ) {
              e.preventDefault();
              props.onMove(e.key === "ArrowDown");
              return;
            }
            if (e.key === "Enter") {
              e.preventDefault();
              clearTimeout(timer.current);
              props.onEnter(e.currentTarget.value);
            }
          }}
        />
        <span className="fsd" id="fsd">
          {props.count}
        </span>
        <button
          type="button"
          className="fsgo"
          id="fsgo"
          aria-label={W.search.submit}
          onClick={() => {
            clearTimeout(timer.current);
            props.onApply(input.current?.value ?? "");
          }}
        >
          <ReturnIcon />
        </button>
      </div>
    </div>
  );
}
