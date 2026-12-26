// The entity screen: the names agents declared, the most mentioned first, beside a card
// with the chosen name in full (its aliases, which agent declared it and when, the
// records that mention it, its relations to other names), as the design prototype
// draws it. Up and Down choose and the card follows; a relation leaves the card as it
// is and shows where the other name is in the list for a moment.

import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { parseStored, ymd } from "../format";
import { Loading } from "../Loading";
import { Unavailable } from "../memory/Unavailable";
import { Cut, Nothing } from "../Nothing";
import { sourceKey, sourceNow } from "../source";
import {
  aliasParts,
  countText,
  type EntityRow,
  endName,
  isPath,
  type Mention,
  markParts,
  matchesQuery,
  memoryAuthors,
  type Relation,
  relationView,
} from "./data";
import { EntitiesEmpty } from "./EntitiesEmpty";
import { useEntityDetail, useEntityList } from "./useEntities";
import "./entities.css";

type Tab = "mentions" | "relations";

/** What the screen was showing when it was left, so it comes back as it was. */
interface Kept {
  /** The source it was of: another one has other names, and its own numbers for them. */
  of: string;
  q: string;
  sel: EntityRow | null;
  tab: Tab;
  listTop: number;
  bodyTop: number;
}
let kept: Kept | null = null;

const p2 = (n: number) => String(n).padStart(2, "0");
/** A stored time as date and time of day; the text itself when it is not one. */
function localTime(ts: string) {
  const d = parseStored(ts);
  return d ? `${ymd(d)} ${p2(d.getHours())}:${p2(d.getMinutes())}` : ts;
}

const LEAD =
  "エージェントが宣言した名前(人・プロジェクト・場所など)です。言及の多い順に並びます。";

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A name with the query marked in it. */
function Marked({ text, query }: { text: string; query: string }) {
  return <Parts parts={markParts(text, query)} />;
}

/** Text with some parts marked. */
function Parts({ parts }: { parts: { text: string; hit: boolean }[] }) {
  if (parts.length === 1 && !parts[0].hit) return <>{parts[0].text}</>;
  return (
    <>
      {parts.map((p, i) =>
        p.hit ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one text in order
          <mark className="en-mark" key={i}>
            {p.text}
          </mark>
        ) : (
          p.text
        ),
      )}
    </>
  );
}

function Name({ name, query = "" }: { name: string; query?: string }) {
  return isPath(name) ? (
    <span className="en-path">
      <Marked text={name} query={query} />
    </span>
  ) : (
    <Marked text={name} query={query} />
  );
}

const Chevron = () => (
  <svg
    aria-hidden="true"
    width="14"
    height="14"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M6 3.5L10.5 8 6 12.5" />
  </svg>
);

const Arrow = () => (
  <svg
    className="en-arrow"
    aria-hidden="true"
    width="26"
    height="12"
    viewBox="0 0 26 12"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M1 6h23M19 1.5 24 6l-5 4.5" />
  </svg>
);

/** Calls `onSeen` when the element comes into view, while `active`. */
function useSeen(active: boolean, onSeen: () => void) {
  const seen = useRef(onSeen);
  seen.current = onSeen;
  const observer = useRef<IntersectionObserver | null>(null);
  useEffect(() => () => observer.current?.disconnect(), []);
  return useCallback(
    (el: HTMLElement | null) => {
      observer.current?.disconnect();
      observer.current = null;
      if (!el || !active) return;
      observer.current = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) seen.current();
      });
      observer.current.observe(el);
    },
    [active],
  );
}

export function Entities({ onConnect }: { onConnect: () => void }) {
  const [of] = useState(() => sourceKey(sourceNow()));
  const start = useRef(kept?.of === of ? kept : null).current;
  const [text, setText] = useState(start?.q ?? "");
  const [q, setQ] = useState(start?.q ?? "");
  const composing = useRef(false);
  const list = useEntityList(q);
  const [sel, setSel] = useState<EntityRow | null>(start?.sel ?? null);
  const [tab, setTab] = useState<Tab>(start?.tab ?? "mentions");
  const detail = useEntityDetail(sel?.id ?? null);
  const [copied, setCopied] = useState(false);
  const [status, setStatus] = useState("");
  const copyTimer = useRef(0);
  const [pending, setPending] = useState<number | null>(null);
  const [reveal, setReveal] = useState(false);
  // Counts the choices made from the keyboard, each of which takes the focus to the
  // card's name, the chosen row's own included.
  const [headTurn, setHeadTurn] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLHeadingElement>(null);
  const scroll = useRef({
    list: start?.listTop ?? 0,
    body: start?.bodyTop ?? 0,
  });

  const rows = list.shown.state === "ready" ? list.shown.rows : [];
  const cut = list.shown.state === "ready" && list.shown.cut;
  const rowsQuery = list.shown.state === "ready" ? list.shown.query : "";

  // The first name is chosen when the list first comes; a chosen name is kept current.
  useEffect(() => {
    if (list.shown.state !== "ready") return;
    if (!sel) {
      if (list.shown.rows.length) setSel(list.shown.rows[0]);
      return;
    }
    const fresh = list.shown.rows.find((r) => r.id === sel.id);
    if (fresh && fresh !== sel) setSel(fresh);
  }, [list.shown, sel]);

  // Kept for the next visit.
  const now = { of, q, sel, tab };
  const latest = useRef(now);
  latest.current = now;
  useEffect(
    () => () => {
      kept = {
        ...latest.current,
        listTop: scroll.current.list,
        bodyTop: scroll.current.body,
      };
      clearTimeout(copyTimer.current);
    },
    [],
  );

  // The scroll positions of the last visit, once the list and the card are drawn.
  const listPlaced = useRef(false);
  useLayoutEffect(() => {
    if (listPlaced.current || list.shown.state !== "ready" || !listRef.current)
      return;
    listPlaced.current = true;
    listRef.current.scrollTop = scroll.current.list;
  });
  const bodyPlaced = useRef(false);
  useLayoutEffect(() => {
    if (
      bodyPlaced.current ||
      detail.shown.state !== "ready" ||
      !bodyRef.current
    )
      return;
    bodyPlaced.current = true;
    bodyRef.current.scrollTop = scroll.current.body;
  });

  // A name kept from an earlier visit that is gone from the store: the first is
  // chosen, or none while the list shows no row (a cleared search brings the first).
  useEffect(() => {
    if (detail.shown.state !== "failed" || !sel) return;
    const e = detail.shown.error;
    if (e.kind !== "http" || e.status !== 404) return;
    const first = rows[0];
    if (!first) setSel(null);
    else if (first.id !== sel.id) setSel(first);
  }, [detail.shown, sel, rows]);

  const rowEl = (id: number) =>
    listRef.current?.querySelector<HTMLElement>(`.en-row[data-id="${id}"]`) ??
    null;

  function choose(row: EntityRow, head: boolean) {
    setSel(row);
    setCopied(false);
    setStatus("");
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    if (head) setHeadTurn((n) => n + 1);
  }
  useEffect(() => {
    if (headTurn) headRef.current?.focus({ preventScroll: true });
  }, [headTurn]);

  function clearSearch(focusInput: boolean) {
    setText("");
    setQ("");
    setReveal(true);
    if (focusInput) inputRef.current?.focus();
  }

  // After a search is cleared, the chosen row is brought into view.
  useEffect(() => {
    if (!reveal || !list.settled || !sel) return;
    setReveal(false);
    rowEl(sel.id)?.scrollIntoView({ block: "nearest" });
  });

  // A relation shows where the other name is in the list, with the chosen look for a
  // moment; held without motion when motion is reduced. A search that hides the name
  // is cleared first, and pages are read until the name comes.
  function pointAt(id: number) {
    if (!rowEl(id) && q) {
      setText("");
      setQ("");
    }
    // The row can be past where the list was cut, so that page is asked for again.
    if (cut) list.next();
    setPending(id);
  }
  useEffect(() => {
    if (pending === null) return;
    const row = rowEl(pending);
    if (row) {
      setPending(null);
      const still = reduced();
      row.scrollIntoView({
        block: "nearest",
        behavior: still ? "auto" : "smooth",
      });
      row.classList.remove("en-ping", "en-pinged");
      void row.offsetWidth;
      if (still) {
        row.classList.add("en-pinged");
        setTimeout(() => rowEl(pending)?.classList.remove("en-pinged"), 1200);
      } else {
        row.classList.add("en-ping");
        row.addEventListener(
          "animationend",
          () => row.classList.remove("en-ping"),
          { once: true },
        );
      }
    } else if (list.settled) {
      // A page that failed is not asked for again and again.
      if (list.more && !cut) list.next();
      else setPending(null);
    }
  });

  function copy(name: string) {
    const done = () => {
      setCopied(true);
      setStatus(`${name}をコピーしました`);
      clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => {
        setCopied(false);
        setStatus("");
      }, 2000);
    };
    try {
      navigator.clipboard.writeText(name).then(done, done);
    } catch {
      done();
    }
  }

  function onKeyDown(ev: KeyboardEvent<HTMLDivElement>) {
    const target = ev.target as HTMLElement;
    if (target === inputRef.current) {
      if (composing.current || ev.nativeEvent.isComposing) return;
      if (ev.key === "ArrowDown" || ev.key === "Enter") {
        const first = listRef.current?.querySelector<HTMLElement>(".en-row");
        if (first && rows.length) {
          ev.preventDefault();
          choose(rows[0], false);
          first.focus();
        }
      } else if (ev.key === "Escape" && text) {
        ev.preventDefault();
        clearSearch(true);
      }
      return;
    }
    const row = target.closest<HTMLElement>(".en-row");
    if (row && listRef.current?.contains(row)) {
      const els = [...listRef.current.querySelectorAll<HTMLElement>(".en-row")];
      const i = els.indexOf(row);
      let j = -1;
      if (ev.key === "ArrowDown") j = Math.min(els.length - 1, i + 1);
      else if (ev.key === "ArrowUp") {
        if (i === 0) {
          ev.preventDefault();
          inputRef.current?.focus();
          return;
        }
        j = i - 1;
      } else if (ev.key === "Home") j = 0;
      else if (ev.key === "End") j = els.length - 1;
      if (j >= 0) {
        ev.preventDefault();
        const to = rows.find((r) => String(r.id) === els[j].dataset.id);
        if (to) choose(to, false);
        els[j].focus();
        els[j].scrollIntoView({ block: "nearest" });
      }
      return;
    }
    const card = target.closest(".en-card");
    if (ev.key === "Escape" && card) {
      ev.preventDefault();
      const r = sel ? rowEl(sel.id) : null;
      if (r) r.focus();
      else inputRef.current?.focus();
    }
  }

  const lastRow = useSeen(list.more, list.next);
  // The details of the chosen name only: for one drawing after a choice, the hook
  // still holds the last name's.
  const d =
    detail.shown.state === "ready" && detail.shown.detail.id === sel?.id
      ? detail.shown.detail
      : null;
  const lastMention = useSeen(!!d && d.mentions.length < d.mentions_total, () =>
    detail.next("mentions"),
  );
  const lastRelation = useSeen(
    !!d && d.relations.length < d.relations_total,
    () => detail.next("relations"),
  );

  if (list.shown.state === "loading")
    return <Loading title="エンティティ" what="エンティティを読み込み中…" />;
  if (list.shown.state === "failed")
    return <Unavailable error={list.shown.error} onRetry={list.retry} />;
  if (list.all === 0) return <EntitiesEmpty onConnect={onConnect} />;
  if (detail.shown.state === "failed")
    return <Unavailable error={detail.shown.error} onRetry={detail.retry} />;

  const chosenShown = !!sel && rows.some((r) => r.id === sel.id);
  // The card tells the entity as the store has it now, once read; the list's row,
  // which may be from an earlier visit, until then.
  const card: EntityRow | null =
    sel && d
      ? {
          ...sel,
          name: d.name,
          aliases: d.aliases,
          agent_id: d.agent_id,
          created_at: d.created_at,
        }
      : sel;
  const marking = rowsQuery.trim();

  return (
    <main data-ent="">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the keys of the list and the card, handled where they meet, as the prototype does */}
      <div className="en-pane" onKeyDown={onKeyDown}>
        <div>
          <h1>エンティティ</h1>
          <p className="sub">{LEAD}</p>
        </div>
        <div className="en-split">
          <div className="en-left">
            <div className={q.length ? "en-qwrap has-q" : "en-qwrap"}>
              <input
                id="eq"
                className="q"
                type="search"
                placeholder="名前と別名を検索"
                aria-label="名前と別名を検索"
                autoComplete="off"
                ref={inputRef}
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  // The list follows the text as it is typed, but not while a
                  // Japanese input method is composing.
                  if (
                    !composing.current &&
                    !(e.nativeEvent as InputEvent).isComposing
                  )
                    setQ(e.target.value);
                }}
                onCompositionStart={() => {
                  composing.current = true;
                }}
                onCompositionEnd={(e) => {
                  composing.current = false;
                  setQ(e.currentTarget.value);
                }}
              />
              <span className="en-count" aria-live="polite">
                {countText(rowsQuery, list.shown.total, list.all)}
              </span>
              <button
                type="button"
                className="en-qclear"
                data-en-clear=""
                aria-label="検索をクリア"
                hidden={!q.length}
                onClick={() => clearSearch(true)}
              >
                ×
              </button>
            </div>
            {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: the prototype's markup, kept as it is */}
            <div
              className="box en-list"
              aria-label="エンティティの一覧"
              ref={listRef}
              onScroll={(e) => {
                scroll.current.list = e.currentTarget.scrollTop;
              }}
            >
              {rows.length ? (
                rows.map((e, i) => (
                  <EntityButton
                    key={e.id}
                    entity={e}
                    query={marking}
                    chosen={e.id === sel?.id}
                    tabbable={chosenShown ? e.id === sel?.id : i === 0}
                    onChoose={(head) => choose(e, head)}
                    seen={i === rows.length - 1 ? lastRow : undefined}
                  />
                ))
              ) : (
                <div className="en-nomatch">
                  <h2>一致するエンティティはありません</h2>
                  <p>検索語を短くしてください。</p>
                  <button
                    type="button"
                    className="btn"
                    data-en-clear=""
                    onClick={() => clearSearch(true)}
                  >
                    検索をクリア
                  </button>
                </div>
              )}
              {cut && <Cut id="b-ent-more" cut={cut} onAgain={list.next} />}
            </div>
          </div>
          <section className="cd en-card" aria-label="選択したエンティティ">
            {!card && !rows.length && (
              <Nothing line="選択中のエンティティはありません" />
            )}
            <div className="en-chead">
              {card && (
                <div className="en-title">
                  <h2 tabIndex={-1} ref={headRef}>
                    <Name name={card.name} />
                  </h2>
                  <button
                    type="button"
                    className="btn en-copy"
                    data-en-copy=""
                    onClick={() => copy(card.name)}
                  >
                    {copied ? "コピー済み" : "名前をコピー"}
                  </button>
                </div>
              )}
              {card && q.trim() && !matchesQuery(card, q) ? (
                <div className="en-out">
                  <span>検索結果に含まれていません。</span>
                  <button
                    type="button"
                    className="en-lnk"
                    data-en-clear=""
                    onClick={() => clearSearch(true)}
                  >
                    検索をクリア
                  </button>
                </div>
              ) : null}
              <span
                className="en-sr"
                role="status"
                aria-live="polite"
                data-en-status=""
              >
                {status}
              </span>
            </div>
            <div
              className="en-cbody"
              ref={bodyRef}
              onScroll={(e) => {
                scroll.current.body = e.currentTarget.scrollTop;
              }}
            >
              {card && (
                <>
                  <div className="kv3 en-kv">
                    {card.aliases.length ? (
                      <>
                        <span className="k2">別名</span>
                        <span>{card.aliases.join(", ")}</span>
                      </>
                    ) : null}
                    <span className="k2">エージェント(宣言元)</span>
                    <span>{card.agent_id}</span>
                    <span className="k2">宣言日時</span>
                    <span>{localTime(card.created_at)}</span>
                  </div>
                  {/* biome-ignore lint/a11y/useSemanticElements: the prototype's markup, kept as it is; a fieldset would draw differently */}
                  <div className="en-tabs" role="group" aria-label="表示内容">
                    <button
                      type="button"
                      data-en-tab="mentions"
                      aria-pressed={tab === "mentions"}
                      onClick={() => {
                        setTab("mentions");
                        if (bodyRef.current) bodyRef.current.scrollTop = 0;
                      }}
                    >
                      {"言及している記録 "}
                      <span className="en-tabn">
                        {(d ? d.mentions_total : card.mentions).toLocaleString(
                          "en-US",
                        )}
                      </span>
                    </button>
                    <button
                      type="button"
                      data-en-tab="relations"
                      aria-pressed={tab === "relations"}
                      onClick={() => {
                        setTab("relations");
                        if (bodyRef.current) bodyRef.current.scrollTop = 0;
                      }}
                    >
                      {"関係 "}
                      <span className="en-tabn">
                        {(d
                          ? d.relations_total
                          : card.relations
                        ).toLocaleString("en-US")}
                      </span>
                    </button>
                  </div>
                  <section
                    className="en-sec"
                    aria-label={
                      tab === "mentions" ? "言及している記録" : "関係"
                    }
                  >
                    {d &&
                      (tab === "mentions" ? (
                        <Mentions
                          mentions={d.mentions}
                          authors={memoryAuthors(detail.mentioning)}
                          seen={lastMention}
                        />
                      ) : (
                        <Relations
                          relations={d.relations}
                          self={card.id}
                          onPoint={pointAt}
                          seen={lastRelation}
                        />
                      ))}
                    {d && detail.cut?.part === tab && (
                      <Cut
                        id="b-ent-part"
                        cut={detail.cut.at}
                        onAgain={() => detail.next(tab)}
                      />
                    )}
                  </section>
                </>
              )}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}

function EntityButton(props: {
  entity: EntityRow;
  query: string;
  chosen: boolean;
  tabbable: boolean;
  onChoose: (head: boolean) => void;
  seen?: (el: HTMLElement | null) => void;
}) {
  const e = props.entity;
  return (
    <button
      type="button"
      className={props.chosen ? "en-row sel" : "en-row"}
      data-id={e.id}
      aria-current={props.chosen ? "true" : undefined}
      tabIndex={props.tabbable ? 0 : -1}
      ref={props.seen}
      // A row chosen from the keyboard takes the focus to the card's name.
      onClick={(ev) => props.onChoose(ev.detail === 0)}
    >
      <span className="en-l1">
        <span className="t">
          <Name name={e.name} query={props.query} />
        </span>
        {e.aliases.length ? (
          <span className="en-alias">
            <Parts parts={aliasParts(e.aliases, props.query)} />
          </span>
        ) : null}
      </span>
      <span className="mt">
        <span>{`言及${e.mentions.toLocaleString("en-US")}件`}</span>
        <span>{`関係${e.relations.toLocaleString("en-US")}件`}</span>
        <span>{e.agent_id}</span>
      </span>
    </button>
  );
}

/** Each record that mentions the entity, newest declared first. The prototype shows
 * a sentence many memories repeat once, but the store answers with the start of each
 * record, cut and with its stamp lines and spacing taken out, so two equal starts do
 * not prove the memories equal: every record is shown on its own. */
function Mentions(props: {
  mentions: Mention[];
  authors: Map<number, { agent: string; timestamp: string }>;
  seen: (el: HTMLElement | null) => void;
}) {
  const ms = props.mentions;
  if (!ms.length)
    return (
      <p className="none">
        このエンティティに言及していると宣言された記憶・エピソードはありません。
      </p>
    );
  return (
    <>
      {ms.map((m, i) => {
        const by = m.kind === "mem" ? props.authors.get(m.id) : undefined;
        return (
          <div
            className="mi"
            key={`${m.kind}:${m.id}`}
            ref={i === ms.length - 1 ? props.seen : undefined}
          >
            <div className="tx">{endName(m)}</div>
            {by ? (
              <div className="mt">
                <span>{by.agent}</span>
                <span>{localTime(by.timestamp)}</span>
              </div>
            ) : null}
          </div>
        );
      })}
    </>
  );
}

function Relations(props: {
  relations: Relation[];
  self: number;
  onPoint: (id: number) => void;
  seen: (el: HTMLElement | null) => void;
}) {
  const rels = props.relations;
  if (!rels.length) return <p className="none">宣言された関係はありません。</p>;
  return (
    <div className="en-rels">
      {rels.map((r, i) => (
        <RelationItem
          key={r.id}
          relation={r}
          self={props.self}
          onPoint={props.onPoint}
          seen={i === rels.length - 1 ? props.seen : undefined}
        />
      ))}
    </div>
  );
}

function RelationItem(props: {
  relation: Relation;
  self: number;
  onPoint: (id: number) => void;
  seen?: (el: HTMLElement | null) => void;
}) {
  const r = props.relation;
  const v = relationView(r, props.self);
  const target = v.target;
  // Only a name can be shown in the list: a relation to a memory or an episode is
  // told, not followed.
  if (target === null)
    return (
      <div className="en-rel" ref={props.seen}>
        <Said relation={r} view={v} />
      </div>
    );
  return (
    <button
      type="button"
      className="en-rel"
      ref={props.seen}
      data-en-rel={target}
      aria-label={v.label}
      onClick={() => props.onPoint(target)}
    >
      <Said relation={r} view={v} />
      <span className="en-go">
        <Chevron />
      </span>
    </button>
  );
}

function Said({
  relation: r,
  view: v,
}: {
  relation: Relation;
  view: ReturnType<typeof relationView>;
}) {
  return (
    <span className="en-reltext">
      <End end={r.subject} self={v.subjectSelf} />
      <span className="en-pred">{r.predicate}</span>
      <Arrow />
      <End end={r.object} self={v.objectSelf} />
    </span>
  );
}

function End({ end, self }: { end: Relation["subject"]; self: boolean }) {
  const name = endName(end);
  return (
    <span className={self ? "en-self" : "en-other"}>
      {end.kind === "entity" ? <Name name={name} /> : name}
    </span>
  );
}
