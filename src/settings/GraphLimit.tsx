// The rows of the settings screen's "general" section for the graph view: how many
// memories it draws at once, and which come first.
import { useState } from "react";
import type { GraphCap } from "../graph/graphView";
import { countOf, FEWEST, GIVEN, keepLimit, readLimit } from "../graph/limit";

const LIMIT = "グラフビューで画面に表示する記憶の数を制限する";
const PRIO = "よく想起される記憶を優先する";

export function GraphLimit() {
  const [limit, setLimit] = useState(readLimit);
  // What is typed, until it is taken as the number.
  const [typed, setTyped] = useState(String(limit.n));
  const [failed, setFailed] = useState(false);

  function change(to: Partial<GraphCap>) {
    const next = { ...limit, ...to };
    const kept = keepLimit(next);
    setFailed(!kept);
    if (kept) setLimit(next);
    setTyped(String(kept ? next.n : limit.n));
  }
  const take = () => {
    // Left empty, the number stays as it was.
    const n = typed.trim() ? countOf(typed) : limit.n;
    if (n === limit.n) setTyped(String(n));
    else change({ n });
  };

  return (
    <div className="box">
      <div className="srow">
        <div className="f1">
          <div>{LIMIT}</div>
          <div className="d">
            グラフビューで扱う記憶は新しいものから{GIVEN.toLocaleString()}
            件までです。オンのときは入力した件数({FEWEST}〜
            {GIVEN.toLocaleString()}
            件)まで一度に表示され、拡大すると範囲内の記憶がより多く表示されます。オフのときは扱う記憶がすべて表示されます。
          </div>
          {failed && (
            <div className="d w" role="alert">
              設定を変更できませんでした。
            </div>
          )}
        </div>
        <label className="numf">
          <input
            id="gcap-n"
            className="q"
            type="number"
            min={FEWEST}
            max={GIVEN}
            step={100}
            value={typed}
            aria-label="画面に表示する記憶の数"
            disabled={!limit.cap}
            onChange={(e) => setTyped(e.target.value)}
            onBlur={take}
            onKeyDown={(e) => {
              if (e.key === "Enter") take();
            }}
          />
          <span>件</span>
        </label>
        <button
          type="button"
          className="sw"
          role="switch"
          id="sw-gcap"
          aria-checked={limit.cap}
          aria-label={LIMIT}
          onClick={() => change({ cap: !limit.cap })}
        >
          <i />
        </button>
      </div>
      <div className="srow nest">
        <div className="f1">
          <div>{PRIO}</div>
          <div className="d">
            想起された回数が多い記憶から表示します。オフにすると、新しい記憶から表示します。
          </div>
        </div>
        <button
          type="button"
          className="sw"
          role="switch"
          id="sw-gprio"
          aria-checked={limit.prio}
          aria-label={PRIO}
          disabled={!limit.cap}
          onClick={() => change({ prio: !limit.prio })}
        >
          <i />
        </button>
      </div>
    </div>
  );
}
