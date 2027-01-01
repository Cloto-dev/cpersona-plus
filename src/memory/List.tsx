// The memory list: every memory, newest first, as the design prototype lists them.
// While a search is applied it lists the search's results instead, best first.

import type { MemoryRow } from "../api";
import { fmt } from "../format";
import { Loading } from "../Loading";
import type { OpenRecord } from "../memoryPage/useMemoryPages";
import { Cut, Nothing } from "../Nothing";
import { SearchHead } from "../search/SearchHead";
import { useHitScroll } from "../search/useHitScroll";
import type { ListSearch } from "../search/useSearch";
import { W } from "../words";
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
  const { shown, retry, last, more } = usePaged<MemoryRow>("memories");
  const box = useHitScroll("rl", search?.hit);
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
      {rows && (
        <div className="box" id="ml" ref={box}>
          {rows.length ? (
            rows.map((r, i) => (
              <div
                className={search?.hit?.id === r.id ? "lr hit" : "lr"}
                data-k={`rl-${r.id}`}
                key={r.id}
                ref={!search && i === rows.length - 1 ? last : undefined}
              >
                <OpenRow of={r} text={r.snippet} onOpen={onOpen}>
                  <span>{W.memory.recalls(r.recall_count)}</span>
                </OpenRow>
              </div>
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
