import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APPS, type AppId, type AppStatus } from "../connections/apps";
import type { Store, Stores } from "../process/data";
import { type Facts, followReach, whyOf } from "./reach";

const store = (path: string, more: Partial<Store> = {}): Store => ({
  path,
  chosen: false,
  old: false,
  version: null,
  memory: null,
  behind: false,
  running: false,
  started_at: null,
  last_used: null,
  held: false,
  holdable: true,
  startable: true,
  act: null,
  ...more,
});
/** What was found: no AI app has a CPersona but those given. */
const facts = (
  stores: Store[],
  apps: Partial<Record<AppId, Partial<AppStatus>>> = {},
  can = true,
): Facts => ({
  stores: {
    home: "/h",
    stores,
    embedding: null,
    verbs: { hold: can, start: can },
  },
  apps: APPS.map(
    ({ id }) =>
      ({
        id,
        present: true,
        ours: false,
        other: false,
        unreadable: false,
        local: null,
        remote: null,
        ...apps[id],
      }) as AppStatus,
  ),
});
const OURS = { ours: true };
const OLD = { other: true, local: "old" } as const;
const OTHER = { other: true, local: "other" } as const;
const SERVER = { other: true, remote: "set" } as const;
const SEEN = { remote: "seen" } as const;
/** The app's own CPersona is there, is not yet, or does not start. */
const READY = { needed: false, damaged: false };
const UNSET = { needed: true, damaged: false };
const DAMAGED = { needed: true, damaged: true };
/** A store whose file is there and that no service was noted for. */
const PLAIN = { startable: false };

describe("why no service answers", () => {
  it("is a store that is stopped or paused, where it can be started", () => {
    const held = store("/held.db", { held: true });
    const paused = store("/paused.db", { last_used: "2026-12-20" });
    const older = store("/older.db", { last_used: "2026-12-19" });
    const why = (...of: Parameters<typeof facts>) => whyOf(facts(...of), READY);
    const shown = (s: Store, can = true) => ({ is: "stopped", store: s, can });
    expect(why([held], { code: OURS })).toEqual(shown(held));
    expect(why([older, paused], { code: OURS })).toEqual(shown(paused));
    // As in the menu bar: only the user can start the one kept stopped.
    expect(why([paused, held])).toEqual(shown(held));
    const starting = store("/s.db", { act: { verb: "start", stage: "doing" } });
    expect(why([held, starting])).toEqual(shown(starting, false));
    // It is said to be stopped also when the app cannot start it.
    expect(why([held], {}, false)).toEqual(shown(held, false));
    // One that is paused starts by itself then, as is said of any other.
    expect(why([paused], { code: OURS }, false)).toEqual({ is: "unknown" });
    expect(why([store("/new.db", PLAIN)], { code: OURS })).toEqual({
      is: "unknown",
    });
    // One that runs by now has only to be read again.
    expect(why([held, store("/r.db", { running: true })])).toEqual({
      is: "unknown",
    });
  });

  it("is told of the store chosen in the setup alone", () => {
    const mine = store("/mine.db", { chosen: true });
    const why = (chosen: Store, can = true) =>
      whyOf(
        facts(
          [
            store("/held.db", { held: true }),
            store("/runs.db", { running: true }),
            store("/late.db", { last_used: "2026-12-20" }),
            chosen,
          ],
          { cursor: SERVER },
          can,
        ),
        READY,
      );
    expect(why(mine)).toEqual({ is: "stopped", store: mine, can: true });
    const held = { ...mine, held: true };
    expect(why(held, false)).toEqual({
      is: "stopped",
      store: held,
      can: false,
    });
    // It runs by now, and has only to be read again.
    expect(why({ ...mine, running: true })).toEqual({ is: "unknown" });
    // No service was ever noted for it, whatever is known of another store.
    const plain = facts([{ ...mine, ...PLAIN }, store("/b.db")], {
      code: OTHER,
    });
    expect(whyOf(plain, UNSET).is).toBe("no-service");
  });

  it("is another install without a service, where that is known", () => {
    const is = (...of: Parameters<typeof facts>) =>
      whyOf(facts(...of), UNSET).is;
    expect(is([], { code: OLD })).toBe("no-service");
    expect(is([], { code: OLD, codex: SERVER })).toBe("no-service");
    expect(is([store("/a.db", PLAIN)], { code: OTHER })).toBe("no-service");
    // A version that is not known is not taken for an old one.
    expect(is([], { code: OTHER })).toBe("unknown");
    expect(is([], { code: OLD, codex: OTHER })).toBe("unknown");
    // Its store is not there yet, or one of theirs had a service.
    const gone = store("/a.db", { startable: false, holdable: false });
    expect(is([gone], { code: OTHER })).toBe("unknown");
    const both = [store("/a.db", PLAIN), store("/b.db")];
    expect(is(both, { code: OTHER }, false)).toBe("unknown");
    // The app's own entry has one started.
    expect(is([], { code: OLD, codex: OURS })).toBe("unknown");
  });

  it("is a CPersona on a server alone, and only by the AI apps' settings", () => {
    const is = (needed: boolean, ...of: Parameters<typeof facts>) =>
      whyOf(facts(...of), { needed, damaged: false }).is;
    for (const needed of [true, false]) {
      expect(is(needed, [], { cursor: SERVER })).toBe("remote");
      expect(is(needed, [], { cursor: SERVER, code: OTHER })).toBe("unknown");
      expect(is(needed, [], { cursor: SERVER, code: OURS })).toBe("unknown");
      // What such a file holds is not known.
      const unreadable = { cursor: SERVER, code: { unreadable: true } };
      expect(is(needed, [], unreadable)).toBe("unknown");
    }
    expect(is(false, [], { code: SEEN })).toBe("unknown");
  });

  it("is that nothing is set up, with a connector told only as a sign", () => {
    expect(whyOf(facts([]), UNSET)).toEqual({ is: "unset", connector: false });
    expect(whyOf(facts([], { code: SEEN }), UNSET)).toEqual({
      is: "unset",
      connector: true,
    });
    // The app's own entry starts nothing without the CPersona it is for.
    expect(whyOf(facts([], { code: OURS }), UNSET).is).toBe("unset");
    expect(whyOf(facts([]), READY)).toEqual({ is: "unknown" });
    const unreadable = facts([], { code: { unreadable: true } });
    expect(whyOf(unreadable, UNSET)).toEqual({ is: "unknown" });
    // One that was set up and does not start is not one that never was.
    expect(whyOf(facts([], { code: OURS }), DAMAGED)).toEqual({
      is: "damaged",
    });
    // Another install that is turned off is there all the same.
    expect(whyOf(facts([], { code: { other: true } }), UNSET)).toEqual({
      is: "unknown",
    });
  });
});

describe("finding out", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function following(found: () => Facts | null) {
    const did = { looks: 0, started: [] as string[], runs: 0 };
    const told: (Facts | null)[] = [];
    let began = () => {};
    const followed = followReach(
      async () => {
        did.looks++;
        const now = found();
        if (!now) throw "no";
        return now;
      },
      (path) => {
        did.started.push(path);
        return new Promise<void>((done) => {
          began = done;
        });
      },
      (facts) => told.push(facts),
      () => did.runs++,
    );
    return { did, told, followed, began: () => began() };
  }
  const minutes = () => vi.advanceTimersByTimeAsync(10 * 60_000);
  const states = (told: Stores | undefined) =>
    told?.stores.map((s) => [s.path, s.running, s.act?.stage]);

  it("looks once and no more, however long the screen stands", async () => {
    for (const found of [facts([store("/a.db")]), facts([], {}, false), null]) {
      const f = following(() => found);
      await minutes();
      expect(f.did.looks).toBe(1);
      expect(f.told).toEqual([found]);
      f.followed.end();
    }
  });

  it("looks a second time when the app's CPersona had not said what it can do", async () => {
    let can = false;
    const f = following(() => facts([store("/a.db")], {}, can));
    await vi.advanceTimersByTimeAsync(0);
    can = true;
    await minutes();
    expect(f.did.looks).toBe(2);
    expect(f.told.map((t) => t?.stores.verbs.start)).toEqual([false, true]);
    // One that never says is not asked for ever.
    const never = following(() => facts([store("/a.db")], {}, false));
    await minutes();
    expect(never.did.looks).toBe(2);
    const left = following(() => facts([store("/a.db")], {}, false));
    await vi.advanceTimersByTimeAsync(0);
    left.followed.end();
    await minutes();
    expect(left.did.looks).toBe(1);
  });

  it("starts the store, and reads the memories once its service runs", async () => {
    let running = false;
    const f = following(() =>
      facts([store("/a.db", { running }), store("/b.db")]),
    );
    await vi.advanceTimersByTimeAsync(0);
    f.followed.start("/a.db");
    expect(f.did.started).toEqual(["/a.db"]);
    expect(states(f.told[1]?.stores)).toEqual([
      ["/a.db", false, "doing"],
      ["/b.db", false, undefined],
    ]);
    expect(f.did.runs).toBe(0);
    running = true;
    f.began();
    await minutes();
    expect([f.did.looks, f.did.runs]).toEqual([2, 1]);
  });

  it("says that a store was not started, whatever else runs", async () => {
    const act = { verb: "start", stage: "failed" } as const;
    let tried = false;
    const f = following(() =>
      facts([
        store("/a.db", tried ? { act } : {}),
        store("/b.db", { running: tried }),
      ]),
    );
    await vi.advanceTimersByTimeAsync(0);
    f.followed.start("/a.db");
    tried = true;
    f.began();
    await minutes();
    expect(f.did.runs).toBe(0);
    expect(states(f.told[f.told.length - 1]?.stores)?.[0]).toEqual([
      "/a.db",
      false,
      "failed",
    ]);
  });

  it("tells nothing once the screen was left", async () => {
    let running = false;
    const f = following(() => facts([store("/a.db", { running })]));
    await vi.advanceTimersByTimeAsync(0);
    f.followed.start("/a.db");
    const told = f.told.length;
    f.followed.end();
    running = true;
    f.began();
    await minutes();
    expect([f.told.length, f.did.runs]).toEqual([told, 0]);
  });
});
