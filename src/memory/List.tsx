// The memory list: every memory, newest first, as the design prototype lists them.
// While a search is applied it lists the search's results instead, best first.

import { AgentMark } from "../agentMark";
import type { MemoryRow } from "../api";
import { fmt, whenStored } from "../format";
import { Loading } from "../Loading";
import { Cut, Nothing } from "../Nothing";
import { SearchHead } from "../search/SearchHead";
import { useHitScroll } from "../search/useHitScroll";
import type { ListSearch } from "../search/useSearch";
import { Unavailable } from "./Unavailable";
import { usePaged } from "./usePaged";
import "./rows.css";

export function List({
  search = null,
}: {
  search?: ListSearch<MemoryRow> | null;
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
    return <Loading title="記憶" what="記憶を読み込み中…" />;
  if (shown.state === "failed")
    return <Unavailable error={shown.error} onRetry={retry} />;
  // Until the first answer comes there are no rows: the list's own order under a
  // search would pass for a ranking.
  const rows = search ? ranked?.rows : shown.rows;
  return (
    <main>
      <div>
        <h1>記憶</h1>
        <p className="sub">
          <span data-b="n">{fmt(shown.total)}</span>件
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
                <div className="tx">{r.snippet}</div>
                <div className="mt">
                  <span className="agn">
                    <AgentMark agent={r.agent_id} px={14} />
                    {r.agent_id}
                  </span>
                  <span>{whenStored(r.timestamp)}</span>
                  <span>想起回数: {r.recall_count}</span>
                </div>
              </div>
            ))
          ) : (
            // The search's own line above has the button that clears it.
            <Nothing
              line={search ? "一致する記憶はありません" : "記憶はありません"}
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
