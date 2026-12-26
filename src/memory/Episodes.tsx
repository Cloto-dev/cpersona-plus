// The episode list: the summaries of past conversations, the latest first, as
// the design prototype lists them. The prototype also showed how many memories
// each conversation left; the store does not link episodes to memories, so that
// goes. While a search is applied it lists the search's results instead, best first.

import { AgentMark } from "../agentMark";
import type { EpisodeRow } from "../api";
import { fmt, whenStored } from "../format";
import { Loading } from "../Loading";
import { Cut, Nothing } from "../Nothing";
import { SearchHead } from "../search/SearchHead";
import { useHitScroll } from "../search/useHitScroll";
import type { ListSearch } from "../search/useSearch";
import { episodeTime } from "./episode";
import { Unavailable } from "./Unavailable";
import { usePaged } from "./usePaged";
import "./rows.css";

export function Episodes({
  search = null,
}: {
  search?: ListSearch<EpisodeRow> | null;
}) {
  const { shown, retry, last, more } = usePaged<EpisodeRow>("episodes");
  const box = useHitScroll("ep", search?.hit);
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
    return <Loading title="エピソード" what="エピソードを読み込み中…" />;
  if (shown.state === "failed")
    return <Unavailable error={shown.error} onRetry={retry} />;
  // Until the first answer comes there are no rows: the list's own order under a
  // search would pass for a ranking.
  const rows = search ? ranked?.rows : shown.rows;
  return (
    <main>
      <div>
        <h1>エピソード</h1>
        <p className="sub">{fmt(shown.total)}件</p>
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
                <div className="tx">{e.snippet}</div>
                <div className="mt">
                  <span className="agn">
                    <AgentMark agent={e.agent_id} px={14} />
                    {e.agent_id}
                  </span>
                  <span>{whenStored(episodeTime(e))}</span>
                </div>
              </div>
            ))
          ) : (
            // The search's own line above has the button that clears it.
            <Nothing
              line={
                search
                  ? "一致するエピソードはありません"
                  : "エピソードはありません"
              }
            />
          )}
          {!search && shown.cut && (
            <Cut id="b-more" cut={shown.cut} onAgain={more} />
          )}
        </div>
      )}
    </main>
  );
}
