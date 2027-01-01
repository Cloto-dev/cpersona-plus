// One write: the record as it is now or what was done, what can be told of the change, and
// what else was done with the record. The history keeps no text, so the text of before a
// change cannot be shown.
import { dateTimeStored } from "../format";
import { useRead } from "../useRead";
import { W } from "../words";
import {
  type HistoryPage,
  type HistoryRow,
  listQuery,
  NO_FILTER,
  rowKey,
  type WriteRow,
} from "./data";
import {
  Agent,
  Card,
  KindMark,
  LongText,
  Page,
  Reading,
  RefLink,
  Rows,
} from "./parts";
import {
  cutTitle,
  facts,
  notes,
  recordText,
  rowText,
  sameText,
  theRecord,
  unnamed,
} from "./rows";

/** How many rows of a record's history its page shows. */
const RECENT = 10;

export function WritePage({
  row,
  onBack,
  onRef,
  onOpen,
}: {
  row: WriteRow;
  onBack: () => void;
  onRef: (ref: string) => void;
  onOpen: (row: HistoryRow) => void;
}) {
  const { text, faint } = rowText(row);
  const title = cutTitle(text);
  const record = theRecord(row);
  // The one record whose history is shown, however the page is told.
  const only = row.refs.length === 1 ? row.refs[0] : null;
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
          {only && <RefLink of={only} onRef={onRef} />}
        </>
      }
    >
      <Card title={W.history.change}>
        <dl className="hi-facts">
          {facts(row).map((f) => (
            <div key={f.name}>
              <dt className={f.id ? "mono2" : undefined}>{f.name}</dt>
              <dd>{f.value}</dd>
            </div>
          ))}
        </dl>
        {notes(row).map((note) => (
          <p className="hi-note" key={note}>
            {note}
          </p>
        ))}
      </Card>
      {record && !row.records[record]?.missing && (
        <Content of={record} title={title} start={text} />
      )}
      {!record && row.refs.length > 0 && (
        <Card title={W.history.records}>
          <Records row={row} onRef={onRef} />
        </Card>
      )}
      {only && (
        <RecordHistory
          of={only}
          current={rowKey(row)}
          onRef={onRef}
          onOpen={onOpen}
        />
      )}
    </Page>
  );
}

/** The record in full, where the heading has only its start. */
function Content({
  of,
  title,
  start,
}: {
  of: string;
  title: string;
  /** As much of the record as came with the row, for as long as there is no more. */
  start: string;
}) {
  const [kind, id] = of.split(":");
  const { read, retry } = useRead<{ content?: string; summary?: string }>(
    kind === "ep" ? "episode" : "memory",
    { id },
  );
  // Not found: it was deleted since the list was read.
  const failed =
    read.state === "failed" &&
    !(read.error.kind === "http" && read.error.status === 404);
  const full =
    read.state === "ready"
      ? (read.data.content ?? read.data.summary ?? start)
      : start;
  if (!failed && sameText(title, full)) return null;
  return (
    <Card title={W.history.content}>
      {failed ? <Reading failed={retry} /> : <LongText text={full} />}
    </Card>
  );
}

/** The records a write names: the first ones by their text, the others by number. */
function Records({
  row,
  onRef,
}: {
  row: WriteRow;
  onRef: (ref: string) => void;
}) {
  const told = row.refs.filter((ref) => row.records[ref]);
  const others = row.refs.filter((ref) => !row.records[ref]);
  const rest = unnamed(row);
  return (
    <>
      {told.map((ref) => {
        const { text, faint } = recordText(row.records[ref], ref);
        return (
          <div className="mi" key={ref}>
            <div className={faint ? "tx hi-faint" : "tx"}>{text}</div>
            <div className="mt">
              <RefLink of={ref} onRef={onRef} />
            </div>
          </div>
        );
      })}
      {others.length > 0 && (
        <p className="hi-refs">
          {others.map((ref) => (
            <RefLink key={ref} of={ref} onRef={onRef} />
          ))}
        </p>
      )}
      {rest !== 0 && <p className="hi-note">{W.history.restOfRefs(rest)}</p>}
    </>
  );
}

function RecordHistory({
  of,
  current,
  onRef,
  onOpen,
}: {
  of: string;
  current: string;
  onRef: (ref: string) => void;
  onOpen: (row: HistoryRow) => void;
}) {
  const { read, retry } = useRead<HistoryPage>(
    "recalls",
    listQuery({ ...NO_FILTER, q: of }, null, RECENT),
  );
  return (
    <section>
      <h2 className="gsh">{W.history.recordHistory}</h2>
      {read.state === "ready" ? (
        <div className="box hi-rows">
          <Rows rows={read.data.rows} current={current} onOpen={onOpen} />
          {read.data.next !== null && (
            <div className="pg-line">
              <button type="button" className="lnk" onClick={() => onRef(of)}>
                {W.history.wholeHistory(of)}
              </button>
            </div>
          )}
        </div>
      ) : (
        <Reading failed={read.state === "failed" ? retry : null} />
      )}
    </section>
  );
}
