// The line above a ranked list: what was searched for, how many results, what the
// ranking lacks, and the button that clears the search. Until the first answer comes
// it says that the search runs.
import type { Ranking } from "./rank";
import { notes } from "./search";
import "./search.css";

export function SearchHead({
  query,
  ranking,
  onClear,
}: {
  query: string;
  /** Null while there is no answer yet. */
  ranking: Ranking<unknown> | null;
  onClear: () => void;
}) {
  return (
    <div className="fsh">
      <span>
        {ranking
          ? `「${query}」の想起結果: ${ranking.rows.length}件`
          : `「${query}」の想起結果を検索中…`}
        {ranking &&
          notes(ranking).map((note) => (
            <small className="fsn" key={note}>
              {note}
            </small>
          ))}
      </span>
      <button type="button" className="btn" id="b-sclear" onClick={onClear}>
        検索をクリア
      </button>
    </div>
  );
}
