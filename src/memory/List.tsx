// The memory list: every memory, newest first, as the design prototype lists them.
// While a search is applied it lists the search's results instead, best first.

import { useEffect, useRef } from "react";
import type { MemoryRow } from "../api";
import { fmt } from "../format";
import { Loading } from "../Loading";
import type { OpenRecord } from "../memoryPage/useMemoryPages";
import { Cut, Nothing } from "../Nothing";
import { SearchHead } from "../search/SearchHead";
import { useHitScroll } from "../search/useHitScroll";
import type { ListSearch } from "../search/useSearch";
import { W } from "../words";
import { Compose, Saved } from "../writing/Compose";
import { LockButton, LockFailed, LockMark } from "../writing/Lock";
import { useLock } from "../writing/useLock";
import { useWriter } from "../writing/Writer";
import { OpenRow } from "./OpenRow";
import { Unavailable } from "./Unavailable";
import { usePaged } from "./usePaged";

const TITLE = W.shell.screens.list;
const WORDS = W.memory.list;

export function List({
  search = null,
  onOpen,
}: {
  search?: ListSearch<MemoryRow> | null;
  onOpen: OpenRecord;
}) {
  const paged = usePaged<MemoryRow>("memories");
  const { shown, retry, last, more, renew } = paged;
  const writer = useWriter();
  const wrote = writer?.wrote ?? 0;
  const read = useRef(wrote);
  useEffect(() => {
    if (read.current !== wrote) renew();
    read.current = wrote;
  }, [wrote, renew]);
  const box = useHitScroll("rl", search?.hit, search?.ranked?.query);
  const ranked = search?.ranked;
  if (ranked && "error" in ranked)
    return (
      <Unavailable
        error={ranked.error}
        onRetry={() => search?.retry()}
        onClear={search?.clear}
      />
    );
  if (shown.state === "loading")
    return <Loading title={TITLE} what={WORDS.loading} />;
  if (shown.state === "failed")
    return <Unavailable error={shown.error} onRetry={retry} />;
  // Until the first answer comes there are no rows: the list's own order under a
  // search would pass for a ranking.
  const rows = search ? ranked?.rows : shown.rows;
  return (
    <main>
      <div>
        <h1>{TITLE}</h1>
        <p className="sub">
          <span data-b="n">{fmt(shown.total)}</span>
          {WORDS.unit(shown.total)}
        </p>
      </div>
      {search && (
        <SearchHead
          query={ranked?.query ?? search.query}
          ranking={ranked ?? null}
          onClear={search.clear}
        />
      )}
      {!search && writer && <Compose onOpen={onOpen} />}
      {!search &&
        (writer?.elsewhere ||
          (writer?.saved &&
            !paged.renewing &&
            !shown.rows.some((r) => r.id === writer.saved))) && <Saved alone />}
      {rows && (
        <div className="box" id="ml" ref={box}>
          {rows.length ? (
            rows.map((r, i) => (
              <Row
                key={r.id}
                of={r}
                hit={search?.hit?.id === r.id}
                last={!search && i === rows.length - 1 ? last : undefined}
                onOpen={onOpen}
              />
            ))
          ) : (
            // The search's own line above has the button that clears it.
            <Nothing line={search ? WORDS.noMatch : WORDS.none} />
          )}
          {!search && shown.cut && (
            <Cut id="b-more" cut={shown.cut} onAgain={more} />
          )}
        </div>
      )}
    </main>
  );
}

function Row(props: {
  of: MemoryRow;
  hit: boolean;
  last?: (el: HTMLDivElement | null) => void;
  onOpen: OpenRecord;
}) {
  const { of } = props;
  const writer = useWriter();
  const lock = useLock(writer?.store ?? null, of);
  const about = `tx-${of.id}`;
  const fresh = writer?.saved === of.id;
  const is = [
    "lr",
    (writer || lock.locked) && "locks",
    fresh && "fresh",
    props.hit && "hit",
  ];
  return (
    <>
      <div
        className={is.filter(Boolean).join(" ")}
        data-k={`rl-${of.id}`}
        ref={props.last}
      >
        <OpenRow of={of} text={of.snippet} textId={about} onOpen={props.onOpen}>
          <span>{W.memory.recalls(of.recall_count)}</span>
        </OpenRow>
        {writer ? (
          <LockButton
            id={`b-lock-${of.id}`}
            className="wr-rowlock"
            of={lock}
            about={about}
          />
        ) : (
          <LockMark of={lock} />
        )}
      </div>
      {fresh && <Saved />}
      {lock.failed && (
        <div className="wr-note">
          <LockFailed of={lock} />
        </div>
      )}
    </>
  );
}
