import { describe, expect, it } from "vitest";
import {
  APPS,
  type AppId,
  type AppStatus,
  connected,
  type Plugin,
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
    through: null,
    plugin: null,
  }));

/** A board whose reads and changes are answered by hand, and what it last told. */
function board() {
  let last: Known = { state: "loading" };
  const reads: ((rows: AppStatus[] | null) => void)[] = [];
  const changes: {
    id: AppId;
    dir: Way;
    plugin?: Plugin | null;
    end: (refused?: unknown) => void;
  }[] = [];
  const b = connectionBoard(
    () =>
      new Promise((answer, refuse) =>
        reads.push((list) => (list ? answer(list) : refuse("no"))),
      ),
    (id, dir, plugin) =>
      new Promise((answer, refuse) =>
        changes.push({
          id,
          dir,
          plugin,
          end: (refused) => (refused ? refuse(refused) : answer(null)),
        }),
      ),
    (known) => {
      last = known;
    },
  );
  const settle = () => new Promise((done) => setTimeout(done));
  return {
    ...b,
    reads,
    changes,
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
    expect(known.state === "ready" && known.notes.map((n) => n.plugin)).toEqual(
      [null, "other", null, null, null, null],
    );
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
    expect(b.changes.map((c) => [c.id, c.plugin])).toEqual([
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
});
