import { describe, expect, it } from "vitest";
import {
  APPS,
  type AppId,
  type AppStatus,
  connected,
  type Plan,
  type Seen,
  type Way,
} from "./apps";
import { connectionBoard, type Known } from "./board";

/** Every app found, with an entry of ours in those named. */
const rows = (...ours: AppId[]): AppStatus[] =>
  APPS.map(({ id }) => ({
    id,
    present: true,
    ours: ours.includes(id),
    other: false,
    unreadable: false,
    blocked: null,
    switch_blocked: null,
    undo: null,
    through: null,
    new_store: false,
    local: null,
    remote: null,
    uses: null,
    local_blocked: null,
    remote_blocked: null,
    drops_settings: false,
    plugin: null,
  }));

/** A board whose reads and changes are answered by hand, and what it last told. */
function board() {
  let last: Known = { state: "loading" };
  const reads: ((rows: AppStatus[] | null) => void)[] = [];
  const changes: {
    id: AppId;
    dir: Way;
    seen: Seen;
    end: (refused?: unknown) => void;
  }[] = [];
  const asked: { id: AppId; end: (plan: Plan | Error) => void }[] = [];
  const b = connectionBoard(
    () =>
      new Promise((answer, refuse) =>
        reads.push((list) => (list ? answer(list) : refuse("no"))),
      ),
    (id, dir, seen) =>
      new Promise((answer, refuse) =>
        changes.push({
          id,
          dir,
          seen,
          end: (refused) => (refused ? refuse(refused) : answer(null)),
        }),
      ),
    (known) => {
      last = known;
    },
    (id) =>
      new Promise((answer, refuse) =>
        asked.push({
          id,
          end: (plan) => ("entry" in plan ? answer(plan) : refuse(plan)),
        }),
      ),
  );
  const settle = () => new Promise((done) => setTimeout(done));
  return {
    ...b,
    reads,
    changes,
    asked,
    told: async (ask: number, plan: Plan | Error) => {
      asked[ask].end(plan);
      await settle();
    },
    /** What the screen has of a row's plan. */
    plan: (id: AppId) =>
      last.state === "ready"
        ? last.notes[APPS.findIndex((a) => a.id === id)].plan
        : undefined,
    answer: async (read: number, list: AppStatus[] | null) => {
      reads[read](list);
      await settle();
    },
    end: async (change: number, refused?: unknown) => {
      changes[change].end(refused);
      await settle();
    },
    /** One row as "state", "busy:dir", and "!reason" for a change that failed. */
    row: (id: AppId) => {
      if (last.state !== "ready") return last.state;
      const i = APPS.findIndex((a) => a.id === id);
      const c = last.conns[i];
      const { failed } = last.notes[i];
      return (
        (c.state === "busy" ? `busy:${c.dir}` : c.state) +
        (failed ? `!${failed}` : "")
      );
    },
    known: () => last,
    /** One row's note, and whether it counts as connected. */
    at: (id: AppId) => {
      if (last.state !== "ready") throw new Error(last.state);
      const i = APPS.findIndex((a) => a.id === id);
      return { ...last.notes[i], connected: connected(last.conns[i]) };
    },
  };
}

/** A board that has read its rows. */
async function ready(...ours: AppId[]) {
  const b = board();
  b.read();
  await b.answer(0, rows(...ours));
  return b;
}

describe("connectionBoard", () => {
  it("shows what was found, with why a row is blocked", async () => {
    const b = board();
    b.read();
    expect(b.row("code")).toBe("loading");
    const found = rows("code");
    found[3].blocked = "other_install";
    found[5].through = "code";
    found[3].new_store = true;
    found[1].plugin = "other";
    await b.answer(0, found);
    expect(b.row("code")).toBe("on");
    const known = b.known();
    expect(
      known.state === "ready" && known.notes.map((n) => n.blocked),
    ).toEqual([null, null, null, "other_install", null, null]);
    expect(
      known.state === "ready" && known.notes.map((n) => n.through),
    ).toEqual([null, null, null, null, null, "code"]);
    expect(
      known.state === "ready" && known.notes.map((n) => n.newStore),
    ).toEqual([false, false, false, true, false, false]);
    expect(known.state === "ready" && known.notes.map((n) => n.plugin)).toEqual(
      [null, "other", null, null, null, null],
    );
  });

  it("shows which CPersona a row uses, and what is in the way of each place", async () => {
    const b = board();
    b.read();
    const found = rows("code");
    const uses = { kind: "remote", id: "r_7f3a9c2e" } as const;
    Object.assign(found[0], {
      uses,
      local_blocked: "store_settings",
      remote_blocked: "no_relay",
      drops_settings: true,
    });
    await b.answer(0, found);
    expect(b.at("code")).toMatchObject({
      uses,
      localBlocked: "store_settings",
      remoteBlocked: "no_relay",
      dropsSettings: true,
    });
  });

  it("tells a change the place that was chosen, where one was", async () => {
    const b = await ready("code");
    const to = { kind: "remote", id: "r_7f3a9c2e" } as const;
    b.set("cursor", "on", to);
    b.set("code", "off");
    expect(b.changes.map((c) => c.seen.to)).toEqual([to, undefined]);
  });

  it("ends a read once what it found is shown", async () => {
    const b = await ready();
    let shown = "";
    const read = b.read().then(() => {
      shown = b.row("code");
    });
    await b.answer(1, rows("code"));
    await read;
    expect(shown).toBe("on");
  });

  it("says so when the apps could not be looked for", async () => {
    const b = board();
    b.read();
    await b.answer(0, null);
    expect(b.known()).toEqual({ state: "failed" });
  });

  it("keeps a row busy until the settings were read after its change", async () => {
    const b = await ready("code");
    b.set("cursor", "on");
    b.set("code", "off");
    expect(b.changes.map((c) => [c.id, c.dir])).toEqual([
      ["cursor", "on"],
      ["code", "off"],
    ]);
    expect([b.row("cursor"), b.row("code"), b.row("agy")]).toEqual([
      "busy:on",
      "busy:off",
      "off",
    ]);
    await b.end(0);
    expect(b.row("cursor")).toBe("busy:on");
    await b.answer(1, rows("code", "cursor"));
    // The other change still runs, whatever that read found.
    expect([b.row("cursor"), b.row("code")]).toEqual(["on", "busy:off"]);
    await b.end(1);
    await b.answer(2, rows("cursor"));
    expect([b.row("cursor"), b.row("code")]).toEqual(["on", "off"]);
  });

  it("shows what the settings hold, not what the change should have left", async () => {
    const b = await ready();
    b.set("cursor", "on");
    await b.end(0);
    await b.answer(1, rows());
    expect(b.row("cursor")).toBe("off");
  });

  it("does not take a read that began before a change ended for its result", async () => {
    const b = await ready();
    b.set("cursor", "on");
    b.read();
    await b.end(0);
    await b.answer(1, rows());
    expect(b.row("cursor")).toBe("busy:on");
    await b.answer(2, rows("cursor"));
    expect(b.row("cursor")).toBe("on");
  });

  it("says why a change did not happen until the row is changed again or the screen is left", async () => {
    const b = await ready();
    b.set("codex", "on");
    await b.end(0, { reason: "no_command" });
    expect(b.row("codex")).toBe("busy:on");
    await b.answer(1, rows());
    expect(b.row("codex")).toBe("off!no_command");
    expect(b.row("code")).toBe("off");

    b.set("codex", "on");
    expect(b.row("codex")).toBe("busy:on");
    // An answer that gives no reason of ours is a plain failure.
    await b.end(1, "command connect_app not found");
    await b.answer(2, rows());
    expect(b.row("codex")).toBe("off!failed");

    b.leave();
    b.read();
    await b.answer(3, rows());
    expect(b.row("codex")).toBe("off");
  });

  it("keeps which way a change that did not happen was to go", async () => {
    const b = await ready("code");
    b.set("code", "off");
    b.set("codex", "on");
    await b.end(0, { reason: "plugin" });
    await b.end(1, { reason: "plugin" });
    await b.answer(2, rows("code", "codex"));
    expect([b.at("code").asked, b.at("codex").asked]).toEqual(["off", "on"]);
    expect(b.at("cursor").asked).toBeUndefined();
  });

  it("tells a change the plugin its row shows", async () => {
    const b = board();
    b.read();
    const found = rows("code");
    found[0].plugin = "other";
    found[1].plugin = "absent";
    await b.answer(0, found);
    for (const id of ["code", "codex", "cursor"] as const) b.set(id, "on");
    expect(b.changes.map((c) => [c.id, c.seen.plugin])).toEqual([
      ["code", "other"],
      ["codex", "absent"],
      ["cursor", null],
    ]);
  });

  it("leaves a row connected or not, as it is, while it changes", async () => {
    const b = await ready("code");
    b.set("code", "on");
    b.set("codex", "off");
    expect([b.at("code").connected, b.at("codex").connected]).toEqual([
      true,
      false,
    ]);
  });

  it("runs one change of a row at a time", async () => {
    const b = await ready();
    b.set("code", "on");
    b.set("code", "off");
    await b.end(0);
    b.set("code", "off");
    expect(b.changes).toHaveLength(1);
    await b.answer(1, rows("code"));
    b.set("code", "off");
    expect(b.changes).toHaveLength(2);
  });

  it("drops a read when the screen is left, and finishes a change with the next", async () => {
    const b = await ready();
    b.set("code", "on");
    await b.end(0);
    b.leave();
    await b.answer(1, rows());
    expect(b.row("code")).toBe("busy:on");
    b.read();
    await b.answer(2, rows("code"));
    expect(b.row("code")).toBe("on");
  });

  const PLAN: Plan = {
    entry: "cpersona",
    starts: "uvx",
    from: "2.6.7",
    to: "2.7.0b1",
    store: "/s.db",
    keeps: [],
    others: [],
  };
  const refusal = (reason: string) => Object.assign(new Error(), { reason });

  it("passes on whether a switch is offered and can be undone", async () => {
    const b = board();
    b.read();
    const found = rows("code");
    found[0].undo = "ready";
    found[1].blocked = "other_install";
    found[2].blocked = "other_install";
    found[2].switch_blocked = "remote";
    await b.answer(0, found);
    const known = b.known();
    const notes = known.state === "ready" ? known.notes : [];
    expect(notes.map((n) => n.undo)).toEqual(["ready", ...Array(5).fill(null)]);
    expect(notes[1].switchBlocked).toBe(null);
    expect(notes[2].switchBlocked).toBe("remote");
    expect(notes.map((n) => n.other)).toEqual(Array(6).fill(false));
    found[0].other = true;
    b.read();
    await b.answer(1, found);
    const now = b.known();
    expect(now.state === "ready" && now.notes[0].other).toBe(true);
  });

  it("keeps a row connected while one more entry of it is switched", async () => {
    const b = await ready("code");
    const busy = (i: number) => {
      const known = b.known();
      return known.state === "ready" && known.conns[i];
    };
    for (const [ask, id] of (["code", "cursor"] as const).entries()) {
      b.ask(id);
      await b.told(ask, PLAN);
      b.set(id, "switch");
    }
    expect(busy(0)).toEqual({ state: "busy", dir: "switch", from: "on" });
    expect(busy(3)).toEqual({ state: "busy", dir: "switch", from: "off" });
    // Whatever a read finds before the change ended.
    b.read();
    await b.answer(1, rows("cursor"));
    expect(busy(0)).toEqual({ state: "busy", dir: "switch", from: "on" });
    expect(busy(3)).toEqual({ state: "busy", dir: "switch", from: "off" });
  });

  it("switches a row only as the plan it showed says", async () => {
    const b = await ready();
    b.set("cursor", "switch");
    b.ask("cursor");
    b.ask("cursor");
    expect(b.asked).toHaveLength(1);
    expect(b.plan("cursor")).toBe("asking");
    // Nothing was shown yet to agree to.
    b.set("cursor", "switch");
    expect(b.changes).toHaveLength(0);
    await b.told(0, PLAN);
    expect(b.plan("cursor")).toEqual(PLAN);
    expect(b.plan("code")).toBeUndefined();

    b.set("cursor", "switch");
    expect(b.changes[0]).toMatchObject({ id: "cursor", dir: "switch" });
    expect(b.changes[0].seen.plan).toEqual(PLAN);
    expect(b.row("cursor")).toBe("busy:switch");
    expect(b.plan("cursor")).toBeUndefined();
    b.ask("cursor");
    expect(b.asked).toHaveLength(1);
    await b.end(0, { reason: "changed" });
    await b.answer(1, rows());
    expect(b.row("cursor")).toBe("off!changed");
    // The next try asks again.
    b.set("cursor", "switch");
    expect(b.changes).toHaveLength(1);
  });

  it("changes nothing when the user cancels, or leaves the screen", async () => {
    const b = await ready();
    b.ask("cursor");
    await b.told(0, PLAN);
    b.cancel("cursor");
    expect(b.plan("cursor")).toBeUndefined();
    b.set("cursor", "switch");

    // An answer that comes after that is not shown.
    b.ask("codex");
    b.leave();
    b.read();
    await b.answer(1, rows());
    await b.told(1, PLAN);
    expect(b.plan("codex")).toBeUndefined();
    b.ask("codex");
    b.leave();
    await b.told(2, refusal("newer"));
    expect(b.reads).toHaveLength(2);
    b.read();
    await b.answer(2, rows());
    expect(b.row("codex")).toBe("off");
    expect(b.changes).toHaveLength(0);
  });

  it("says why a switch cannot be made, and reads the settings again", async () => {
    const b = await ready();
    b.ask("cursor");
    await b.told(0, refusal("newer"));
    expect(b.reads).toHaveLength(2);
    await b.answer(1, rows());
    expect(b.row("cursor")).toBe("off!newer");
    expect(b.plan("cursor")).toBeUndefined();
    b.ask("cursor");
    expect(b.row("cursor")).toBe("off");
  });

  it("asks for the open plans again when the change of another row has ended", async () => {
    const b = await ready();
    b.ask("code");
    await b.told(0, { ...PLAN, others: ["codex", "cursor"] });
    b.ask("cursor");
    b.ask("codex");
    await b.told(2, { ...PLAN, others: ["code", "cursor"] });
    b.set("codex", "switch");
    // Until it ends, what is shown holds.
    expect(b.plan("code")).toEqual({ ...PLAN, others: ["codex", "cursor"] });
    await b.end(0);
    expect(b.asked).toHaveLength(3);
    await b.answer(1, rows("codex"));
    // The row that was changed is not asked for.
    expect(b.asked.slice(3).map((a) => a.id)).toEqual(["code", "cursor"]);
    expect([b.plan("code"), b.plan("cursor"), b.plan("codex")]).toEqual([
      "asking",
      "asking",
      undefined,
    ]);
    // There is nothing to agree to until the answer comes.
    b.set("code", "switch");
    expect(b.changes).toHaveLength(1);
    // An answer from before that change is dropped.
    await b.told(1, { ...PLAN, others: ["code", "codex"] });
    expect(b.plan("cursor")).toBe("asking");

    await b.told(3, { ...PLAN, others: ["cursor"] });
    expect(b.plan("code")).toEqual({ ...PLAN, others: ["cursor"] });
    b.set("code", "switch");
    expect(b.changes[1].seen.plan).toEqual({ ...PLAN, others: ["cursor"] });
    // What the change left can be in the way of a switch.
    await b.told(4, refusal("store_settings"));
    await b.answer(2, rows("codex"));
    expect(b.row("cursor")).toBe("off!store_settings");
    expect(b.plan("cursor")).toBeUndefined();
  });

  it("does not ask for the open plans again when nothing was changed", async () => {
    const b = await ready();
    b.ask("code");
    await b.told(0, PLAN);
    b.set("codex", "on");
    // A read that began before the change ended.
    b.read();
    await b.answer(1, rows());
    expect(b.plan("code")).toEqual(PLAN);
    expect(b.asked).toHaveLength(1);
    // Whatever came of the change, the settings can be others.
    await b.end(0, { reason: "failed" });
    await b.answer(2, rows());
    expect(b.asked).toHaveLength(2);
    // One the user took away is not asked for.
    b.cancel("code");
    b.set("codex", "on");
    await b.end(1);
    await b.answer(3, rows("codex"));
    expect(b.asked).toHaveLength(2);
  });

  it("undoes a switch as any other change, without a plan", async () => {
    const b = await ready("cursor");
    b.set("cursor", "undo");
    expect(b.changes[0]).toMatchObject({ dir: "undo" });
    expect(b.changes[0].seen.plan).toBe(undefined);
    expect(b.row("cursor")).toBe("busy:undo");
    await b.end(0);
    await b.answer(1, rows());
    expect(b.row("cursor")).toBe("off");
  });
});
