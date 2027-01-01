// What the list and the pages of the history are drawn with.
import {
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { step } from "../Actions";
import { AgentMark } from "../agentMark";
import { Chevron, Line } from "../icons";
import { Back, Reading as ReadingPart, useTakenFocus } from "../pageParts";
import { W } from "../words";
import {
  type Effect,
  EVERY_AGENT,
  type HistoryRow,
  kindOf,
  rowKey,
} from "./data";
import { agentName, byDay, rowText, timeOf, took, writeEnd } from "./rows";

/** What a kind did, as a dot; its word always stands beside it. */
const Dot = ({ effect }: { effect: Effect }) => (
  <i className={`hi-dot ${effect}`} aria-hidden="true" />
);

export function KindMark({ row }: { row: HistoryRow }) {
  const { word, effect } = kindOf(row);
  return (
    <span className="hi-kind">
      <Dot effect={effect} />
      <span className="hi-cut">{word}</span>
    </span>
  );
}

export const Agent = ({ id }: { id: string }) => (
  <span className="agn" title={agentName(id)}>
    {id && id !== EVERY_AGENT && <AgentMark agent={id} px={14} />}
    <span className="hi-cut">{agentName(id)}</span>
  </span>
);

/** What a recall was, where it was not a plain one, and what it has to do with the record
 * the list is of. */
function Tags({ row }: { row: HistoryRow }) {
  if (row.kind !== "recall") return null;
  const tags = [
    row.tool !== "recall" && row.tool,
    row.deep && W.history.deep,
    row.returned_ref !== undefined &&
      (row.returned_ref ? W.history.returnedIt : W.history.candidateOnly),
  ].filter((t) => typeof t === "string");
  return tags.map((t) => (
    <span className="hi-tag" key={t}>
      {t}
    </span>
  ));
}

function Row(props: {
  row: HistoryRow;
  current: boolean;
  onOpen: (row: HistoryRow) => void;
  button?: Ref<HTMLButtonElement>;
}) {
  const { row } = props;
  const { text, faint } = rowText(row);
  return (
    <button
      type="button"
      className="hi-row"
      id={`hi-${rowKey(row)}`}
      aria-current={props.current ? "true" : undefined}
      ref={props.button}
      onClick={() => props.onOpen(row)}
    >
      <span className="hi-hm">{timeOf(row.at)}</span>
      <KindMark row={row} />
      <Agent id={row.agent_id} />
      <span className="hi-text">
        <span className={faint ? "hi-cut hi-faint" : "hi-cut"}>{text}</span>
        <Tags row={row} />
      </span>
      {row.kind === "recall" ? (
        <>
          <span className="n">{W.history.found(row.returned)}</span>
          <span className="n">{took(row.ms)}</span>
        </>
      ) : (
        <span className="n hi-end">{writeEnd(row)}</span>
      )}
      <Chevron to="right" />
    </button>
  );
}

/** The rows under their days. */
export function Rows(props: {
  rows: HistoryRow[];
  onOpen: (row: HistoryRow) => void;
  /** The row whose page is open. */
  current?: string;
  /** The row a page was opened from, and what is to have its button. */
  from?: string | null;
  button?: Ref<HTMLButtonElement>;
}) {
  return byDay(props.rows, new Date()).map(({ day, rows }) => (
    <div key={rowKey(rows[0])}>
      <h2 className="hi-day">{day}</h2>
      {rows.map((row) => (
        <Row
          key={rowKey(row)}
          row={row}
          current={props.current === rowKey(row)}
          onOpen={props.onOpen}
          button={props.from === rowKey(row) ? props.button : undefined}
        />
      ))}
    </div>
  ));
}

/** A record's reference: opens the list of what was done with the record. */
export const RefLink = (props: {
  of: string;
  onRef: (ref: string) => void;
}) => (
  <button
    type="button"
    className="hi-ref"
    onClick={() => props.onRef(props.of)}
  >
    {props.of}
  </button>
);

/** A page that a row opens. The keyboard goes to its heading, as the row it was on is gone. */
export function Page(props: {
  title: string;
  faint?: boolean;
  meta: ReactNode;
  onBack: () => void;
  children: ReactNode;
}) {
  const heading = useTakenFocus<HTMLHeadingElement>();
  return (
    <main className="hi">
      <div>
        <Back id="b-hi-back" onPress={props.onBack}>
          {W.history.back}
        </Back>
        <h1
          ref={heading}
          tabIndex={-1}
          className={props.faint ? "hi-faint" : undefined}
        >
          {props.title}
        </h1>
        <p className="sub hi-meta">{props.meta}</p>
      </div>
      {props.children}
    </main>
  );
}

export const Card = (props: { title: string; children: ReactNode }) => (
  <section className="cd">
    <h2 className="bh">{props.title}</h2>
    {props.children}
  </section>
);

/** How much of a long text, or of a long list, is shown before it is asked for in full. */
const SOME = { letters: 600, items: 10 };

const All = ({ onAll }: { onAll: () => void }) => (
  <button type="button" className="lnk" onClick={onAll}>
    {W.history.showAll}
  </button>
);

export function LongText({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const cut = !all && text.length > SOME.letters;
  return (
    <>
      <p className="hi-body">
        {cut ? `${text.slice(0, SOME.letters)}…` : text}
      </p>
      {cut && <All onAll={() => setAll(true)} />}
    </>
  );
}

export function LongList<T>(props: {
  items: T[];
  draw: (item: T) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  const cut = !all && props.items.length > SOME.items;
  if (!props.items.length) return <p className="none">{W.history.none}</p>;
  return (
    <>
      {(cut ? props.items.slice(0, SOME.items) : props.items).map(props.draw)}
      {cut && <All onAll={() => setAll(true)} />}
    </>
  );
}

const READING = {
  loading: W.history.loadingPage,
  failed: W.history.pageFailed,
  again: W.history.reload,
};
export const Reading = ({ failed }: { failed: (() => void) | null }) => (
  <ReadingPart failed={failed} id="b-hi-page" says={READING} />
);

export interface Option {
  id: string;
  label: string;
  effect?: Effect;
  agent?: string;
  /** A line above it: another group begins. */
  begins?: boolean;
}

/** A filter that is one of a list. */
export function Choice(props: {
  id: string;
  name: string;
  value: string;
  options: Option[];
  onChoose: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const chosen = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    chosen.current?.focus();
    const away = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", away);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("focusin", away);
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    opener.current?.focus();
  };
  const now = props.options.find((o) => o.id === props.value);
  return (
    <div className="hi-choice" ref={box}>
      <button
        type="button"
        className="hi-opener"
        id={`b-hi-${props.id}`}
        ref={opener}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        {props.name} <b className="hi-cut">{now?.label ?? props.value}</b>
        <Line d="M3.5 6 8 10.5 12.5 6" px={12} />
      </button>
      {open && (
        <div
          className="hi-menu"
          role="menu"
          id={id}
          ref={list}
          aria-label={props.name}
          onKeyDown={(e) => {
            if (e.key === "Escape") close();
            else if (e.key === "ArrowDown") step(list.current, 1);
            else if (e.key === "ArrowUp") step(list.current, -1);
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          {props.options.map((o) => (
            <button
              type="button"
              role="menuitemradio"
              id={`b-hi-${props.id}-${o.id}`}
              key={o.id}
              className={o.begins ? "begins" : undefined}
              aria-checked={o.id === props.value}
              ref={o.id === props.value ? chosen : undefined}
              onClick={() => {
                close();
                props.onChoose(o.id);
              }}
            >
              {o.effect && <Dot effect={o.effect} />}
              {o.agent && <AgentMark agent={o.agent} px={14} />}
              <span className="hi-cut">{o.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
