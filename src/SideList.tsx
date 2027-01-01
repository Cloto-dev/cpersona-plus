// The side list of a view: its screens under small headings, each with an icon, and the
// one that is shown marked.
import type { ReactNode } from "react";
import { ListIcon } from "./icons";
import type { SideEntries } from "./screens";

export function SideList<Id extends string>(props: {
  entries: SideEntries<Id>;
  /** What the items' ids begin with. */
  prefix: string;
  current: Id;
  onSelect: (id: Id) => void;
  /** What stands over the screens. */
  top?: ReactNode;
  /** How many of what the screen shows there are. */
  count?: (id: Id) => ReactNode;
}) {
  return (
    <div className="sd">
      {props.top}
      {props.entries.map((entry) => {
        if ("heading" in entry)
          return (
            <div className="gh" key={entry.heading}>
              {entry.heading}
            </div>
          );
        const { id, label, icon } = entry;
        const isCurrent = props.current === id;
        return (
          <button
            type="button"
            className="it m"
            id={`${props.prefix}-${id}`}
            key={id}
            aria-current={isCurrent ? "true" : undefined}
            onClick={() => props.onSelect(id)}
          >
            {isCurrent && <span className="pill" />}
            <span className="nl">
              <ListIcon>{icon}</ListIcon>
              <span>{label}</span>
            </span>
            {props.count?.(id)}
          </button>
        );
      })}
    </div>
  );
}
