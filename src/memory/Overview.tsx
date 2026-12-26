// The memory overview: what the store holds, as the design prototype shows it.
import type { Overview as Data, OverviewRow } from "../api";
import { fmt, ymdStored } from "../format";
import type { OpenRecord } from "../memoryPage/useMemoryPages";
import { W } from "../words";
import { OpenRow } from "./OpenRow";

const WORDS = W.memory.overview;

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
        {recalls && <span>{W.memory.recalls(row.recall_count)}</span>}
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
  const { memories, episodes } = data.counts;
  const [first, last] = data.span;
  return (
    <main>
      <div>
        <h1>{W.shell.screens.overview}</h1>
        <p className="sub">
          {WORDS.before}
          <span data-b="n">{fmt(memories)}</span>
          {WORDS.after(
            memories,
            episodes,
            data.agents.length,
            first && last
              ? { first: ymdStored(first), last: ymdStored(last) }
              : null,
          )}
        </p>
      </div>
      <div className="grid2">
        <Card title={WORDS.recent} caption={WORDS.recentOrder}>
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
            <p className="none">{WORDS.noRecent}</p>
          )}
        </Card>
        <Card
          title={WORDS.recalled}
          caption={recalled.length ? WORDS.recalledOrder : undefined}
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
            <p className="none">{WORDS.noRecalled}</p>
          )}
        </Card>
      </div>
      <section className="cd">
        <h2 className="bh">{WORDS.byAgent}</h2>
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
