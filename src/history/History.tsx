// The history: what was asked of the memory and what was written to it, the latest first,
// in one list that can be narrowed. Each row opens as a page of its own, and the list comes
// back from it as it was left.
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Loading } from "../Loading";
import { Unavailable } from "../memory/Unavailable";
import { usePassedFocus } from "../passFocus";
import { readShown } from "../source";
import { W } from "../words";
import {
  type Filter,
  type HistoryRow,
  isNarrowed,
  KINDS,
  NO_FILTER,
  rowKey,
  showsRecalls,
} from "./data";
import { type Listed, pager } from "./pager";
import { Choice, type Option, Rows } from "./parts";
import { RecallPage } from "./RecallPage";
import { WritePage } from "./WritePage";
import "./history.css";

/** Milliseconds without another key before what is typed is asked for. */
const PAUSE = 250;

/** Where the list was left: the row whose page was opened, or null when the list is shown
 * for a record, from its start. */
interface Place {
  row: string | null;
  top: number;
}

/** `agents`: the ids of those the store has memories of. `chosen`: changes when the user
 * chooses the history in the side list, which shows the list also from one of its pages.
 * `onRecording`: opens the setting that has recalls recorded, where the user can change it. */
export function History({
  agents,
  chosen = 0,
  onRecording,
}: {
  agents: string[];
  chosen?: number;
  onRecording?: () => void;
}) {
  const [listed, setListed] = useState<Listed>({ state: "loading" });
  const [list] = useState(() =>
    pager((q) => readShown("recalls", q), setListed),
  );
  const [filter, setFilter] = useState(NO_FILTER);
  // What the field holds, which is asked for after a pause.
  const [text, setText] = useState("");
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [open, setOpen] = useState<HistoryRow | null>(null);
  const place = useRef<Place | null>(null);
  const main = useRef<HTMLElement>(null);

  const [shownFor, setShownFor] = useState(chosen);
  if (shownFor !== chosen) {
    setShownFor(chosen);
    setOpen(null);
    // The list is shown from its start, and the keyboard stays on the side list.
    place.current = null;
  }

  useEffect(() => list.list(filter), [list, filter]);
  useEffect(
    () => () => {
      list.end();
      clearTimeout(pause.current);
    },
    [list],
  );

  const narrow = useCallback((to: Filter) => {
    clearTimeout(pause.current);
    setText(to.q);
    setFilter(to);
  }, []);
  const type = (typed: string, composing: boolean) => {
    setText(typed);
    clearTimeout(pause.current);
    // What an input method holds is not yet what the user wrote.
    if (composing) return;
    const q = typed.trim();
    pause.current = setTimeout(
      () => setFilter((f) => (f.q === q ? f : { ...f, q })),
      PAUSE,
    );
  };

  const openRow = (row: HistoryRow) => {
    // From one page to another the list stays where it was left.
    if (!open)
      place.current = { row: rowKey(row), top: main.current?.scrollTop ?? 0 };
    setOpen(row);
  };
  const ofRecord = (ref: string) => {
    place.current = { row: null, top: 0 };
    narrow({ ...NO_FILTER, q: ref });
    setOpen(null);
  };

  if (open) {
    const page = { onBack: () => setOpen(null), onRef: ofRecord };
    return open.kind === "recall" ? (
      <RecallPage key={rowKey(open)} row={open} {...page} />
    ) : (
      <WritePage key={rowKey(open)} row={open} {...page} onOpen={openRow} />
    );
  }
  if (listed.state === "loading")
    return <Loading title={W.history.title} what={W.history.loading} />;
  if (listed.state === "failed")
    return (
      <Unavailable
        error={listed.error}
        onRetry={() => list.list(filter)}
        onClear={isNarrowed(filter) ? () => narrow(NO_FILTER) : undefined}
      />
    );
  if (listed.state === "old")
    return (
      <main className="hi">
        <div>
          <h1>{W.history.title}</h1>
          <p className="sub hi-warn">{W.history.tooOld}</p>
        </div>
      </main>
    );
  return (
    <List
      listed={listed}
      filter={filter}
      text={text}
      agents={agents}
      place={place}
      main={main}
      onType={type}
      onNarrow={(part) => narrow({ ...filter, q: text.trim(), ...part })}
      onMore={list.more}
      onOpen={openRow}
      onRecording={listed.choosable ? onRecording : undefined}
    />
  );
}

const KIND_OPTIONS: Option[] = [
  { id: "all", label: W.history.all },
  { id: "recall", label: W.history.kinds.recall, effect: "recall" },
  { id: "write", label: W.history.allWrites },
  ...KINDS.filter((k) => k.id !== "recall").map((k, i) => ({
    id: k.id,
    label: W.history.kinds[k.id],
    effect: k.effect,
    begins: i === 0,
  })),
];

function List(props: {
  listed: Extract<Listed, { state: "ready" }>;
  filter: Filter;
  text: string;
  agents: string[];
  place: RefObject<Place | null>;
  main: RefObject<HTMLElement | null>;
  onType: (typed: string, composing: boolean) => void;
  onNarrow: (part: Partial<Filter>) => void;
  onMore: () => void;
  onOpen: (row: HistoryRow) => void;
  onRecording?: () => void;
}) {
  const { listed, filter, text, place, main } = props;
  const { rows, next } = listed;
  const heading = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [from] = useState(place.current);

  // Back from a page: the list where it was, and the keyboard on the row it was on.
  useLayoutEffect(() => {
    if (!from) return;
    if (main.current) main.current.scrollTop = from.top;
    (button.current ?? heading.current)?.focus({ preventScroll: true });
    place.current = null;
  }, [from, main, place]);

  const nothing = rows.length === 0 && next === null;
  const narrowed = isNarrowed(filter) || text.trim() !== "";
  // Nothing was recorded: there is nothing to narrow, nor to say of the rows.
  const empty = nothing && !narrowed && !isNarrowed(listed.filter);
  // That recalls are not recorded can be why there are no rows, so the user who can change
  // it is told there too.
  const tellsOff = !listed.recalls && (!empty || !!props.onRecording);
  return (
    <main className="hi" ref={main}>
      <div>
        <h1 ref={heading} tabIndex={-1}>
          {W.history.title}
        </h1>
        {empty && <p className="sub">{W.history.nothingYet}</p>}
        {listed.dropped > 0 && (
          <p className="sub hi-warn">{W.history.dropped}</p>
        )}
        {tellsOff && showsRecalls(listed.filter) && (
          <p className="sub hi-off">
            {W.history.recallsOff}
            {props.onRecording && <ToRecording onPress={props.onRecording} />}
          </p>
        )}
      </div>
      {!empty && (
        <>
          <input
            id="hi-q"
            className="q"
            type="search"
            ref={field}
            placeholder={W.history.filter}
            aria-label={W.history.filter}
            autoComplete="off"
            value={text}
            onChange={(e) =>
              props.onType(
                e.target.value,
                (e.nativeEvent as InputEvent).isComposing === true,
              )
            }
            onCompositionEnd={(e) => props.onType(e.currentTarget.value, false)}
          />
          <div className="hi-filters">
            <Choice
              id="kind"
              name={W.history.kind}
              value={filter.kind}
              options={KIND_OPTIONS}
              onChoose={(kind) =>
                props.onNarrow({ kind: kind as Filter["kind"] })
              }
            />
            <Choice
              id="agent"
              name={W.history.agent}
              value={filter.agent}
              options={[
                { id: "", label: W.history.all },
                ...props.agents.map((a) => ({ id: a, label: a, agent: a })),
              ]}
              onChoose={(agent) => props.onNarrow({ agent })}
            />
            {narrowed && (
              <button
                type="button"
                className="lnk"
                id="b-hi-clear"
                onClick={() => {
                  props.onNarrow(NO_FILTER);
                  field.current?.focus();
                }}
              >
                {W.history.clear}
              </button>
            )}
          </div>
          <div
            className="box hi-rows"
            id="hi-list"
            aria-busy={listed.filter !== filter}
          >
            <Rows
              rows={rows}
              onOpen={props.onOpen}
              from={from?.row}
              button={button}
            />
            {nothing && (
              <p className="pg-line" role="status">
                {W.history.noMatch}
              </p>
            )}
            {next !== null &&
              (listed.stuck ? (
                <p className="pg-line" role="alert">
                  {W.history.moreFailed}
                  <button
                    type="button"
                    className="btn"
                    id="b-hi-more"
                    onClick={props.onMore}
                  >
                    {W.history.reload}
                  </button>
                </p>
              ) : (
                // Another element for each answer, so that one that is still in view
                // after a short page, or that came into view while another list was
                // read, is seen again.
                <End key={listed.answer} onSeen={props.onMore} />
              ))}
          </div>
        </>
      )}
    </main>
  );
}

/** Leads to the setting. The history goes with the press, so the keyboard goes on from the
 *  settings screen. */
const ToRecording = ({ onPress }: { onPress: () => void }) => (
  <button
    ref={usePassedFocus<HTMLButtonElement>()}
    type="button"
    className="lnk"
    id="b-hi-recording"
    onClick={onPress}
  >
    {W.history.toRecording}
  </button>
);

/** The end of the rows shown: asks for the next ones when it comes into view. */
function End({ onSeen }: { onSeen: () => void }) {
  const watch = useCallback(
    (el: HTMLParagraphElement) => {
      const observer = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) onSeen();
      });
      observer.observe(el);
      return () => observer.disconnect();
    },
    [onSeen],
  );
  return (
    <p className="pg-line" ref={watch}>
      {W.history.loading}
    </p>
  );
}
