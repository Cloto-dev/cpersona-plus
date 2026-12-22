// What the connections screen knows of its rows: what was found, and the changes
// under way. What a change ends with is only read, never assumed: its row stays busy
// until the settings have been read again after it.
import { latest } from "../search/search";
import {
  APPS,
  type AppId,
  type AppStatus,
  type Conn,
  connsOf,
  type Note,
  type Plugin,
  type Reason,
  type Way,
} from "./apps";

export type Known =
  | { state: "loading" }
  /** Each listed app's state and note, in the order of APPS. */
  | { state: "ready"; conns: Conn[]; notes: Note[] }
  | { state: "failed" };

interface Change {
  dir: Way;
  /** Why it did not happen; null when it did. Not there while it runs. */
  end?: Reason | null;
}

/** The reason a refused change gives; what is not one of ours is a plain failure. */
function reasonOf(e: unknown): Reason {
  const said = e && typeof e === "object" && "reason" in e ? e.reason : null;
  return typeof said === "string" ? (said as Reason) : "failed";
}

export function connectionBoard(
  look: () => Promise<AppStatus[]>,
  change: (id: AppId, dir: Way, plugin?: Plugin | null) => Promise<unknown>,
  tell: (known: Known) => void,
) {
  const tickets = latest();
  const changes = new Map<AppId, Change>();
  const failed = new Map<AppId, { why: Reason; dir: Way }>();
  let found: AppStatus[] | null = null;

  const show = () => {
    if (!found) return tell({ state: "failed" });
    const list = found;
    const conns = connsOf(list).map((c, i): Conn => {
      const running = changes.get(APPS[i].id);
      return running ? { state: "busy", dir: running.dir, from: c.state } : c;
    });
    const notes = APPS.map(({ id }): Note => {
      const row = list.find((f) => f.id === id);
      return {
        blocked: row?.blocked ?? null,
        failed: failed.get(id)?.why,
        asked: failed.get(id)?.dir,
        through: row?.through,
        plugin: row?.plugin,
      };
    });
    tell({ state: "ready", conns, notes });
  };

  /** Reads the settings, and ends when they were read. Only the last read counts, so
   * one that began before a change ended is never taken for what came of it. */
  const read = () => {
    const ticket = tickets.next();
    return look()
      .catch(() => null)
      .then((list) => {
        if (!tickets.isLatest(ticket)) return;
        found = list;
        for (const [id, { dir, end }] of changes) {
          if (end === undefined) continue;
          changes.delete(id);
          if (end) failed.set(id, { why: end, dir });
        }
        show();
      });
  };

  return {
    read,
    /** The screen was left: what went wrong was seen, and a read to come is dropped. */
    leave: () => {
      tickets.next();
      failed.clear();
    },
    /** Changes one row, unless a change of it is under way. The change is told which
     * plugin the row shows, so that none is removed that the user does not know of. */
    set: (id: AppId, dir: Way) => {
      if (changes.has(id)) return;
      const running: Change = { dir };
      changes.set(id, running);
      failed.delete(id);
      show();
      change(id, dir, found?.find((f) => f.id === id)?.plugin)
        .then(() => null, reasonOf)
        .then((end) => {
          running.end = end;
          read();
        });
    },
  };
}
