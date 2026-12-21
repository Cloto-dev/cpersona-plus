// The line above a ranked list: what was searched for, how many results, and the
// button that clears the search.
import "./search.css";

export function SearchHead({
  query,
  n,
  onClear,
}: {
  query: string;
  n: number;
  onClear: () => void;
}) {
  return (
    <div className="fsh">
      <span>{`「${query}」の想起の結果 ${n}件`}</span>
      <button type="button" className="btn" id="b-sclear" onClick={onClear}>
        検索を解除
      </button>
    </div>
  );
}
