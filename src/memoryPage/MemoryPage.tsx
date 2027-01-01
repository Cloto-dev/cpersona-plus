// One memory or one episode in full, as a page over the screen it was opened from: whose it
// is and its time, the whole text, the other facts, and the memories most like a memory.
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AgentMark } from "../agentMark";
import { OpenRow } from "../memory/OpenRow";
import { readerOf } from "../memory/ofSource";
import { Back, Reading, useTakenFocus } from "../pageParts";
import { sourceNow } from "../source";
import { useAnswer } from "../useRead";
import { W } from "../words";
import { LockButton, LockFailed } from "../writing/Lock";
import { type Lockable, useLock } from "../writing/useLock";
import { useWriter } from "../writing/Writer";
import { copyText } from "./copy";
import {
  isGone,
  type Kind,
  lockSays,
  readShown,
  readSimilar,
  type Shown,
} from "./data";
import type { OpenRecord } from "./useMemoryPages";
import "./memoryPage.css";

const WORDS = W.memory.page;

/** How long it is said that the text was copied, in milliseconds. */
const SAID = 2000;
/** The letters of a similar memory that are drawn, of which its row shows two lines. */
const START = 220;
/** Stands for the memory until one is read. */
const NONE: Lockable = { id: 0, agent_id: "", locked: false };
/** They fit in the row where it is wide enough, so that they go on is said by themselves. */
function startOf(text: string): string {
  // Whole characters, each of which is at most two units long.
  const start = [...text.slice(0, 2 * START)].slice(0, START).join("");
  return start.length < text.length ? `${start}…` : start;
}

export function MemoryPage(props: {
  kind: Kind;
  id: number;
  /** How many pages it is over. They stay in the document, so its ids are its own. */
  depth: number;
  /** What the screen is called that the page was opened from. */
  screen: string;
  /** Goes back to the page under it. */
  onPrevious: () => void;
  onLeave: () => void;
  onOpen: OpenRecord;
  onGraph: (id: number) => void;
}) {
  const { kind, id, depth, screen, onLeave } = props;
  const own = (name: string) => (depth ? `${name}-${depth}` : name);
  const [source] = useState(sourceNow);
  const { read, retry } = useAnswer(
    useCallback(
      () => readShown(readerOf(source), kind, id),
      [source, kind, id],
    ),
  );
  // The keyboard goes to what scrolls, so that the text can be read on with it at once.
  const text = useTakenFocus<HTMLElement>();
  const [scrolled, setScrolled] = useState(false);
  const whose = useId();
  /** The button that asks for it goes with the press. */
  const again = (ask: () => void) => () => {
    text.current?.focus({ preventScroll: true });
    ask();
  };
  const shown = read.state === "ready" ? read.data : null;
  const instead = WORDS.instead[kind];
  const writer = useWriter();
  const lock = useLock(writer?.store ?? null, shown?.lock ?? NONE);
  return (
    <div className="mp">
      <main
        className={scrolled ? "mp-in scrolled" : "mp-in"}
        ref={text}
        tabIndex={-1}
        aria-labelledby={shown ? whose : undefined}
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}
      >
        <div className="mp-bar">
          {depth ? (
            <>
              <Back id={own("b-mem-previous")} onPress={props.onPrevious}>
                {WORDS.previous}
              </Back>
              <button
                type="button"
                className="pg-back"
                id={own("b-mem-back")}
                onClick={onLeave}
              >
                {screen}
              </button>
            </>
          ) : (
            <Back id={own("b-mem-back")} onPress={onLeave}>
              {screen}
            </Back>
          )}
          <span className="sp" />
          {writer && shown?.lock && (
            <LockButton
              id={own("b-mem-lock")}
              className="btn wr-lk"
              of={lock}
            />
          )}
          {shown && <Copy id={own("b-mem-copy")} text={shown.text} />}
          {shown?.onGraph && (
            <button
              type="button"
              className="btn"
              id={own("b-mem-graph")}
              onClick={() => props.onGraph(id)}
            >
              {WORDS.onGraph}
            </button>
          )}
        </div>
        {shown ? (
          <>
            <LockFailed of={lock} />
            <article className="cd">
              <p className="mp-by" id={whose}>
                <span className="agn">
                  <AgentMark agent={shown.agent} px={14} />
                  {shown.agent}
                </span>
                <span>
                  <span className="vh">{shown.time.is} </span>
                  {shown.time.at}
                </span>
              </p>
              <div className="mp-text">{shown.text}</div>
              <Facts of={shown} locked={lock.locked} />
            </article>
            {shown.onGraph && (
              <Similar
                id={id}
                button={own("b-mem-similar-again")}
                onOpen={props.onOpen}
                again={again}
              />
            )}
          </>
        ) : read.state === "failed" && isGone(read.error) ? (
          <p className="mp-gone" role="status">
            {instead.gone}
          </p>
        ) : (
          <Reading
            failed={read.state === "failed" ? again(retry) : null}
            id={own("b-mem-again")}
            says={{ ...instead, again: W.shell.again }}
          />
        )}
      </main>
    </div>
  );
}

function Facts({ of, locked }: { of: Shown; locked: boolean }) {
  return (
    <dl className="mp-facts">
      {of.facts.map(
        ({ name, value, long }) =>
          value && (
            <div key={name} className={long ? "long" : undefined}>
              <dt>{name}</dt>
              <dd>{name === WORDS.lock ? lockSays(locked) : value}</dd>
            </div>
          ),
      )}
      <div>
        <dt>{WORDS.number}</dt>
        <dd className="mono2">{of.number}</dd>
      </div>
    </dl>
  );
}

/** The page already says what is read, so what failed is only that this part did. */
const READING = {
  loading: WORDS.similarLoading,
  failed: WORDS.similarFailed,
  again: W.shell.again,
};

function Similar(props: {
  id: number;
  /** The id of the button that reads them again. */
  button: string;
  onOpen: OpenRecord;
  again: (ask: () => void) => () => void;
}) {
  const { id } = props;
  const [source] = useState(sourceNow);
  const { read, retry } = useAnswer(
    useCallback(() => readSimilar(readerOf(source), id), [source, id]),
  );
  const failed = read.state === "failed" ? props.again(retry) : null;
  const reading = <Reading failed={failed} id={props.button} says={READING} />;
  if (read.state === "loading") return reading;
  if (read.state === "ready" && !read.data.rows.length)
    return (
      <p className="mp-none">
        {read.data.hasVector ? WORDS.noSimilar : WORDS.noVector}
      </p>
    );
  return (
    <section>
      <h2 className="gsh">{WORDS.similar}</h2>
      {read.state === "ready" ? (
        <div className="box mp-similar">
          {read.data.rows.map((m) => (
            <div className="lr" key={m.id}>
              <OpenRow of={m} text={startOf(m.content)} onOpen={props.onOpen} />
            </div>
          ))}
        </div>
      ) : (
        reading
      )}
    </section>
  );
}

function Copy({ id, text }: { id: string; text: string }) {
  const [says, setSays] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const press = useRef(0);
  useEffect(
    () => () => {
      press.current++;
      clearTimeout(timer.current);
    },
    [],
  );
  const copy = async () => {
    const n = ++press.current;
    const copied = await copyText(text);
    if (n !== press.current) return;
    setSays(copied ? WORDS.copied : WORDS.copyFailed);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSays(null), SAID);
  };
  return (
    <>
      <button
        type="button"
        className="btn mp-copy"
        id={id}
        aria-label={WORDS.copy}
        onClick={copy}
      >
        {/* Both take their place, so that the button keeps its width. */}
        <span className={says ? "off" : undefined}>{WORDS.copy}</span>
        <span className={says ? undefined : "off"}>{says ?? WORDS.copied}</span>
      </button>
      <span className="vh" role="status">
        {says}
      </span>
    </>
  );
}
