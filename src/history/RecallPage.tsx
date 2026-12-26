// One recall: how the result was formed, what it returned, and what it did not and why, as
// the service kept its trace.
import { dateTimeStored, fmt } from "../format";
import { useRead } from "../useRead";
import { W } from "../words";
import type { RecallRow } from "./data";
import {
  Agent,
  Card,
  KindMark,
  LongList,
  LongText,
  Page,
  Reading,
  RefLink,
} from "./parts";
import { cutTitle, rowText, took } from "./rows";
import { type Judged, type RecallDetail, readTrace, type Stage } from "./trace";

export function RecallPage({
  row,
  onBack,
  onRef,
}: {
  row: RecallRow;
  onBack: () => void;
  onRef: (ref: string) => void;
}) {
  const { read, retry } = useRead<RecallDetail>("recall", {
    id: String(row.id),
  });
  const { text, faint } = rowText(row);
  const title = cutTitle(text);
  return (
    <Page
      title={title}
      faint={faint}
      onBack={onBack}
      meta={
        <>
          <span>{dateTimeStored(row.at)}</span>
          <Agent id={row.agent_id} />
          <KindMark row={row} />
          {row.tool !== "recall" && <span>{row.tool}</span>}
          {row.deep && <span>{W.history.deep}</span>}
          <span>{took(row.ms)}</span>
        </>
      }
    >
      {title !== text && (
        <Card title={W.history.question}>
          <LongText text={text} />
        </Card>
      )}
      {read.state === "ready" ? (
        <Told detail={read.data} onRef={onRef} />
      ) : (
        <Reading failed={read.state === "failed" ? retry : null} />
      )}
    </Page>
  );
}

function Told({
  detail,
  onRef,
}: {
  detail: RecallDetail;
  onRef: (ref: string) => void;
}) {
  const { stages, returned, left } = readTrace(detail);
  const last = detail.tool === "reconstruct" ? W.history.items : undefined;
  const list = (items: Judged[]) => (
    <LongList
      items={items}
      draw={(i) => (
        <Item key={i.ref} item={i} records={detail.records} onRef={onRef} />
      )}
    />
  );
  return (
    <>
      {stages.length > 1 && (
        <Card title={W.history.stagesTitle}>
          <Stages stages={stages} last={last} />
        </Card>
      )}
      <Card title={last ?? W.history.stages.returned}>{list(returned)}</Card>
      {left.length > 0 && <Card title={W.history.left}>{list(left)}</Card>}
    </>
  );
}

function Stages({ stages, last }: { stages: Stage[]; last?: string }) {
  const most = Math.max(1, ...stages.map((s) => s.n));
  return (
    <dl className="hi-stages">
      {stages.map(({ id, n, change }) => (
        <div key={id} className={id === "returned" ? "last" : undefined}>
          <dt>{(id === "returned" && last) || W.history.stages[id]}</dt>
          <dd className="trk" aria-hidden="true">
            <i style={{ width: `${(n / most) * 100}%` }} />
          </dd>
          <dd className="n">{fmt(n)}</dd>
          <dd className="n hi-change">
            {change ? `${change < 0 ? "−" : "+"}${fmt(Math.abs(change))}` : ""}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Item({
  item,
  records,
  onRef,
}: {
  item: Judged;
  records: RecallDetail["records"];
  onRef: (ref: string) => void;
}) {
  const record = records[item.ref];
  const numbered = item.ref.includes(":");
  return (
    <div className="mi">
      {!numbered && <div className="tx">{W.history.profile}</div>}
      {record && (
        <div className={record.missing ? "tx hi-faint" : "tx"}>
          {record.missing ? W.history.unreadable : record.text}
        </div>
      )}
      <div className="mt">
        {numbered && <RefLink of={item.ref} onRef={onRef} />}
        {item.note && <span>{item.note}</span>}
      </div>
    </div>
  );
}
