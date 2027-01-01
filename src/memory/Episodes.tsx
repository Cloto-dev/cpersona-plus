// The episode list: the summaries of past conversations, the latest first, as
// the design prototype lists them. The prototype also showed how many memories
// each conversation left; the store does not link episodes to memories, so that
// goes. While a search is applied it lists the search's results instead, best first.

import type { EpisodeRow } from "../api";
import { Loading } from "../Loading";
import type { OpenRecord } from "../memoryPage/useMemoryPages";
import { Cut, Nothing } from "../Nothing";
import { SearchHead } from "../search/SearchHead";
import { useHitScroll } from "../search/useHitScroll";
import type { ListSearch } from "../search/useSearch";
import { W } from "../words";
import { episodeTime } from "./episode";
import { OpenRow } from "./OpenRow";
import { Unavailable } from "./Unavailable";
import { usePaged } from "./usePaged";

const TITLE = W.shell.screens.episodes;
const WORDS = W.memory.episodes;

export function Episodes({
  search = null,
  onOpen,
}: {
  search?: ListSearch<EpisodeRow> | null;
  onOpen: OpenRecord;
}) {
  const { shown, retry, last, more } = usePaged<EpisodeRow>("episodes");
  const box = useHitScroll("ep", search?.hit, search?.ranked?.query);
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
        <p className="sub">{WORDS.count(shown.total)}</p>
      </div>
      {search && (
        <SearchHead
          query={ranked?.query ?? search.query}
          ranking={ranked ?? null}
          onClear={search.clear}
        />
      )}
      {rows && (
        <div className="box" id="el" ref={box}>
          {rows.length ? (
            rows.map((e, i) => (
              <div
                className={search?.hit?.id === e.id ? "lr hit" : "lr"}
                data-k={`ep-${e.id}`}
                key={e.id}
                ref={!search && i === rows.length - 1 ? last : undefined}
              >
                <OpenRow
                  of={{ ...e, timestamp: episodeTime(e) }}
                  text={e.snippet}
                  onOpen={onOpen}
                />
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
