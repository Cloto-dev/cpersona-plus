// The memory overview: what the store holds, as the design prototype shows it.
import type { Overview as Data, OverviewRow } from "../api";
import { fmt, ymdStored } from "../format";
import type { OpenRecord } from "../memoryPage/useMemoryPages";
import { OpenRow } from "./OpenRow";

/** How many memories each card lists. */
const ROWS = 3;

function MemoryItem({
  row,
  prefix,
  recalls,
  onOpen,
}: {
  row: OverviewRow;
  prefix: string;
  recalls: boolean;
  onOpen: OpenRecord;
}) {
  return (
    <div className="mi" data-k={`${prefix}${row.id}`}>
      <OpenRow of={row} text={row.snippet} onOpen={onOpen}>
        {recalls && <span>想起回数: {row.recall_count}</span>}
      </OpenRow>
    </div>
  );
}

function Card(props: {
  title: string;
  caption?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="cd">
      <h2>{props.title}</h2>
      {props.caption ? <p className="cap">{props.caption}</p> : null}
      {props.children}
    </section>
  );
}

export function Overview({ data, onOpen }: { data: Data; onOpen: OpenRecord }) {
  const recent = data.recent.slice(0, ROWS);
  const recalled = data.recalled.slice(0, ROWS);
  const top = data.agents.length ? data.agents[0].count : 1;
  const [first, last] = data.span;
  return (
    <main>
      <div>
        <h1>概要</h1>
        <p className="sub">
          記憶<span data-b="n">{fmt(data.counts.memories)}</span>件、エピソード
          {fmt(data.counts.episodes)}件、エージェント{data.agents.length}件。
          {first && last
            ? `${ymdStored(first)}から${ymdStored(last)}までの記録が保存されています。`
            : ""}
        </p>
      </div>
      <div className="grid2">
        <Card title="最近の記憶" caption="保存日時の新しい順に表示します。">
          {recent.length ? (
            recent.map((r) => (
              <MemoryItem
                key={r.id}
                row={r}
                prefix="rr-"
                recalls={false}
                onOpen={onOpen}
              />
            ))
          ) : (
            <p className="none">最近の記憶はありません。</p>
          )}
        </Card>
        <Card
          title="よく想起される記憶"
          caption={
            recalled.length ? "想起回数の多い順に表示します。" : undefined
          }
        >
          {recalled.length ? (
            recalled.map((r) => (
              <MemoryItem
                key={r.id}
                row={r}
                prefix="rp-"
                recalls
                onOpen={onOpen}
              />
            ))
          ) : (
            <p className="none">想起された記憶はありません。</p>
          )}
        </Card>
      </div>
      <section className="cd">
        <h2 className="bh">エージェント別</h2>
        {data.agents.map((a) => (
          <div className="br" key={a.id}>
            <span>{a.id}</span>
            <span className="trk">
              <i style={{ width: `${Math.round((a.count / top) * 100)}%` }} />
            </span>
            <span className="n">{fmt(a.count)}</span>
          </div>
        ))}
      </section>
    </main>
  );
}
