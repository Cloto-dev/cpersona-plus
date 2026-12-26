// A row of the process screen's boxes: its name, with a tag where there is one, its one line,
// with the mark of its state also beside a problem, and its buttons. `log` is the id of the
// log's item in the menu.
import { Actions, type Press } from "../Actions";
import { W } from "../words";
import type { Line, ProcessState } from "./data";
import type { Tag } from "./vectors";

export function Row({
  name,
  tag,
  mark,
  line,
  warn,
  main,
  more = [],
  log,
}: Line & {
  name: string;
  tag?: Tag;
  mark: ProcessState;
  main: Press | null;
  more?: Press[];
  log?: string;
}) {
  const logs =
    log && more.length
      ? [{ id: log, label: W.process.log, disabled: true, onPress: () => {} }]
      : [];
  return (
    <div className="row">
      <div className="f1">
        <div className="t">
          {name}
          {tag && (
            <span className="ptag" title={tag.title}>
              {tag.label}
            </span>
          )}
        </div>
        <div className={warn ? "d w" : "d"} role={warn ? "alert" : undefined}>
          <span className={`mk ${mark} svc`} />
          {line}
        </div>
      </div>
      {/* In a narrow window even an empty one would go under a long line. */}
      {(main || more.length > 0) && (
        <Actions of={name} main={main} more={[...more, ...logs]} />
      )}
    </div>
  );
}
