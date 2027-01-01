// What the connections screen knows of its rows: what was found, and the changes
// under way. What a change ends with is only read, never assumed: its row stays busy
// until the settings have been read again after it.
import type { Target } from "../api";
import { latest } from "../search/search";
import {
  APPS,
  type AppId,
  type AppStatus,
  type Conn,
  connsOf,
  type Held,
  type Note,
  type Plan,
  type Reason,
  type Seen,
  stateOf,
  type Way,
} from "./apps";

export type Known =
  | { state: "loading" }
  /** Each listed app's state and note, in the order of APPS. */
  | { state: "ready"; conns: Conn[]; notes: Note[] }
  | { state: "failed" };

interface Change {
  /** Which way, and what the settings held when it began. */
  way: { dir: Way; from?: Held };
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
  change: (id: AppId, dir: Way, seen: Seen) => Promise<unknown>,
  tell: (known: Known) => void,
  plan: (id: AppId) => Promise<Plan>,
) {
  const tickets = latest();
  const changes = new Map<AppId, Change>();
  const failed = new Map<AppId, { why: Reason; dir: Way }>();
  // What a switch of a row would do, once asked for: the plan, or null until it comes. It
  // rests on the settings of every app, so it is asked for again when a change of any ends.
  const plans = new Map<AppId, { plan: Plan | null }>();
  let found: AppStatus[] | null = null;

  const show = () => {
    if (!found) return tell({ state: "failed" });
    const list = found;
    const conns = connsOf(list).map((c, i): Conn => {
      const running = changes.get(APPS[i].id);
      return running ? { state: "busy", ...running.way } : c;
    });
    const notes = APPS.map(({ id }): Note => {
      const row = list.find((f) => f.id === id);
      return {
        blocked: row?.blocked ?? null,
        failed: failed.get(id)?.why,
        asked: failed.get(id)?.dir,
        through: row?.through,
        newStore: row?.new_store,
        plugin: row?.plugin,
        other: row?.other,
        switchBlocked: row?.switch_blocked,
        undo: row?.undo,
        uses: row?.uses,
        localBlocked: row?.local_blocked,
        remoteBlocked: row?.remote_blocked,
        dropsSettings: row?.drops_settings,
        plan: plans.has(id) ? (plans.get(id)?.plan ?? "asking") : undefined,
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
        let ended = false;
        for (const [id, { way, end }] of changes) {
          if (end === undefined) continue;
          ended = true;
          changes.delete(id);
          if (end) failed.set(id, { why: end, dir: way.dir });
        }
        if (ended) for (const id of plans.keys()) work(id);
        show();
      });
  };

  /** Has the app work out what switching a row does. An answer to an earlier question for
   * the row is dropped. */
  const work = (id: AppId) => {
    const asked: { plan: Plan | null } = { plan: null };
    plans.set(id, asked);
    plan(id).then(
      (answer) => {
        asked.plan = answer;
        if (plans.get(id) === asked) show();
      },
      (e) => {
        if (plans.get(id) !== asked) return;
        plans.delete(id);
        failed.set(id, { why: reasonOf(e), dir: "switch" });
        // The settings may be others than the row shows.
        read();
      },
    );
  };

  return {
    read,
    /** The screen was left: what went wrong and what a switch would do were seen, and a
     * read or an answer to come is dropped. */
    leave: () => {
      tickets.next();
      failed.clear();
      plans.clear();
    },
    /** Asks what switching a row does, for the user to agree to. Changes nothing. */
    ask: (id: AppId) => {
      if (changes.has(id) || plans.has(id)) return;
      failed.delete(id);
      work(id);
      show();
    },
    /** The user does not want the switch. */
    cancel: (id: AppId) => {
      plans.delete(id);
      show();
    },
    /** Changes one row, unless a change of it is under way. The change is told what the
     * row showed: a switch is made only as its plan says, and no plugin is removed that the
     * user does not know of. `to` is the CPersona that was chosen for the app, where the
     * change gives it one. */
    set: (id: AppId, dir: Way, to?: Target) => {
      const agreed = plans.get(id)?.plan ?? undefined;
      if (changes.has(id) || (dir === "switch" && !agreed)) return;
      const row = found?.find((f) => f.id === id);
      const app = APPS.find((a) => a.id === id);
      const from = app && stateOf(app, row).state;
      const running: Change = { way: { dir, from } };
      changes.set(id, running);
      plans.delete(id);
      failed.delete(id);
      show();
      change(id, dir, { plugin: row?.plugin, plan: agreed, to })
        .then(() => null, reasonOf)
        .then((end) => {
          running.end = end;
          read();
        });
    },
  };
}
