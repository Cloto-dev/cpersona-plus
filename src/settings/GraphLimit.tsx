// The settings screen's "graph" section: how many memories the graph view draws at once,
// and which come first.
import { useState } from "react";
import type { GraphCap } from "../graph/graphView";
import { countOf, FEWEST, GIVEN, keepLimit, readLimit } from "../graph/limit";
import { Row, Switch } from "./Row";

// Without the section's heading beside it the row's name does not say of what.
const LIMIT = "グラフビューの表示件数の上限";
const PRIO = "よく想起される記憶を優先する";

export function GraphLimit() {
  const [limit, setLimit] = useState(readLimit);
  // What is typed, until it is taken as the number.
  const [typed, setTyped] = useState(String(limit.n));
  // The row whose last change was not kept.
  const [failed, setFailed] = useState<"cap" | "prio" | null>(null);

  function change(to: Partial<GraphCap>) {
    const next = { ...limit, ...to };
    const kept = keepLimit(next);
    setFailed(kept ? null : "prio" in to ? "prio" : "cap");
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
      <Row name="表示件数の上限" failed={failed === "cap"}>
        <label className="numf">
          <input
            id="gcap-n"
            className="q"
            type="number"
            min={FEWEST}
            max={GIVEN}
            step={100}
            value={typed}
            aria-label={LIMIT}
            disabled={!limit.cap}
            onChange={(e) => setTyped(e.target.value)}
            onBlur={take}
            onKeyDown={(e) => {
              if (e.key === "Enter") take();
            }}
          />
          <span>件</span>
        </label>
        <Switch
          id="sw-gcap"
          label={LIMIT}
          on={limit.cap}
          onPress={() => change({ cap: !limit.cap })}
        />
      </Row>
      <Row name={PRIO} failed={failed === "prio"}>
        <Switch
          id="sw-gprio"
          label={PRIO}
          on={limit.prio}
          disabled={!limit.cap}
          onPress={() => change({ prio: !limit.prio })}
        />
      </Row>
    </div>
  );
}
