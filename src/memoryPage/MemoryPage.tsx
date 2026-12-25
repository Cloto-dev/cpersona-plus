// One memory in full, as a page over the screen it was opened from: whose it is and when it
// was stored, the whole text, the other facts, and the memories most like it.
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AgentMark } from "../agentMark";
import { apiGet, type Memory } from "../api";
import { dateTimeStored, fmt } from "../format";
import { OpenRow } from "../memory/OpenRow";
import { AGAIN } from "../Nothing";
import { Back, Reading, useTakenFocus } from "../pageParts";
import { useAnswer, useRead } from "../useRead";
import { copyText } from "./copy";
import { isGone, readSimilar } from "./data";
import type { OpenMemory } from "./useMemoryPages";
import { WORDS } from "./words";
import "./memoryPage.css";

/** How long it is said that the text was copied, in milliseconds. */
const SAID = 2000;
/** The letters of a similar memory that are drawn, of which its row shows two lines. */
const START = 220;

export function MemoryPage(props: {
  id: number;
  /** How many pages it is over. They stay in the document, so its ids are its own. */
  depth: number;
  /** What the screen is called that the page was opened from. */
  screen: string;
  /** Goes back to the page under it. */
  onPrevious: () => void;
  onLeave: () => void;
  onOpen: OpenMemory;
  onGraph: (id: number) => void;
}) {
  const { id, depth, screen, onLeave } = props;
  const own = (name: string) => (depth ? `${name}-${depth}` : name);
  const { read, retry } = useRead<Memory>("memory", { id: String(id) });
  // The keyboard goes to what scrolls, so that the text can be read on with it at once.
  const text = useTakenFocus<HTMLElement>();
  const [scrolled, setScrolled] = useState(false);
  const whose = useId();
  /** The button that asks for it goes with the press. */
  const again = (ask: () => void) => () => {
    text.current?.focus({ preventScroll: true });
    ask();
  };
  const memory = read.state === "ready" ? read.data : null;
  return (
    <main className="mp">
      <section
        className={scrolled ? "mp-in scrolled" : "mp-in"}
        ref={text}
        tabIndex={-1}
        aria-labelledby={memory ? whose : undefined}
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
          {memory && (
            <>
              <Copy id={own("b-mem-copy")} text={memory.content} />
              <button
                type="button"
                className="btn"
                id={own("b-mem-graph")}
                onClick={() => props.onGraph(id)}
              >
                {WORDS.onGraph}
              </button>
            </>
          )}
        </div>
        {memory ? (
          <>
            <article className="cd">
              <p className="mp-by" id={whose}>
                <span className="agn">
                  <AgentMark agent={memory.agent_id} px={14} />
                  {memory.agent_id}
                </span>
                <span>
                  <span className="vh">{WORDS.stored} </span>
                  {dateTimeStored(memory.timestamp)}
                </span>
              </p>
              <div className="mp-text">{memory.content}</div>
              <Facts of={memory} />
            </article>
            <Similar
              id={id}
              button={own("b-mem-similar-again")}
              onOpen={props.onOpen}
              again={again}
            />
          </>
        ) : read.state === "failed" && isGone(read.error) ? (
          <p className="mp-gone" role="status">
            {WORDS.gone}
          </p>
        ) : (
          <Reading
            failed={read.state === "failed" ? again(retry) : null}
            id={own("b-mem-again")}
            says={READING}
          />
        )}
      </section>
    </main>
  );
}

const READING = {
  loading: WORDS.loading,
  failed: WORDS.failed,
  again: AGAIN,
};

function Facts({ of }: { of: Memory }) {
  const facts: [string, string | null][] = [
    [WORDS.recalls, fmt(of.recall_count)],
    [
      WORDS.lastRecalled,
      of.last_recalled_at && dateTimeStored(of.last_recalled_at),
    ],
    [WORDS.lock, of.locked ? WORDS.locked : WORDS.unlocked],
    [WORDS.project, of.project_id],
    [WORDS.channel, of.channel],
  ];
  return (
    <dl className="mp-facts">
      {facts.map(
        ([name, value]) =>
          value && (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ),
      )}
      <div>
        <dt>{WORDS.number}</dt>
        <dd className="mono2">mem:{of.id}</dd>
      </div>
    </dl>
  );
}

function Similar(props: {
  id: number;
  /** The id of the button that reads them again. */
  button: string;
  onOpen: OpenMemory;
  again: (ask: () => void) => () => void;
}) {
  const { id } = props;
  const { read, retry } = useAnswer(
    useCallback(() => readSimilar(apiGet, id), [id]),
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
              <OpenRow
                of={m}
                text={m.content.slice(0, START)}
                onOpen={props.onOpen}
              />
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
