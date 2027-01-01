import { describe, expect, it } from "vitest";
import { checkName } from "../health/data";
import { W } from "../words";
import { en } from "../words/en";
import type { HistoryRow, RecallRow, WriteDetail, WriteRow } from "./data";
import {
  amounts,
  byDay,
  cutTitle,
  facts,
  notes,
  rowText,
  sameText,
  took,
  unnamed,
  writeEnd,
} from "./rows";

const WORDS = W.history;

const write = (
  tool: string,
  detail: WriteDetail = {},
  rest: Partial<WriteRow> = {},
): WriteRow => ({
  kind: "write",
  id: 1,
  at: "2026-12-25T03:00:00Z",
  tool,
  via: "mcp",
  agent_id: "codex",
  project_id: "",
  channel: "",
  refs: [],
  n: 1,
  detail,
  records: {},
  ...rest,
});
const one = (tool: string, text: string | null, detail: WriteDetail = {}) =>
  write(tool, detail, {
    refs: ["mem:12"],
    records: { "mem:12": { text, missing: text === null } },
  });
const recall = (query: string) => ({ kind: "recall", query }) as RecallRow;
const said = (r: HistoryRow) => rowText(r).text;
const D = WORDS.done;
const of = WORDS.count;

describe("the text of a row", () => {
  it("is the question of a recall, or that there was none", () => {
    expect(rowText(recall("鍵"))).toEqual({ text: "鍵", faint: false });
    expect(rowText(recall(" "))).toEqual({
      text: WORDS.noQuestion,
      faint: true,
    });
  });

  it("is the record of a write to one, as it is now", () => {
    expect(rowText(one("update_memory", "今"))).toEqual({
      text: "今",
      faint: false,
    });
    expect(rowText(one("store", null))).toEqual({
      text: WORDS.deleted,
      faint: true,
    });
    // The service told nothing of it, which is not that it is gone.
    expect(rowText(write("store", {}, { refs: ["mem:9"] }))).toEqual({
      text: "mem:9",
      faint: false,
    });
  });

  it("is what was done, and how much, for the other writes", () => {
    const w = one("declare_associations", "今", {
      associations: { entities: 2, aliases: 0, relations: 1, retracted: 0 },
    });
    const declared = "エンティティ2件、関係1件";
    expect(said(w)).toBe(D.declared(declared));
    expect(
      said(write("declare_associations", { associations: { retracted: 3 } })),
    ).toBe(D.retracted(3));
    expect(
      said(
        write("import_memories", {
          counts: { memories: 1200, skipped: 4 },
        }),
      ),
    ).toBe(D.imported("記憶1,200件"));
    expect(said(write("check_health", {}, { n: 42 }))).toBe(D.repaired(42));
    expect(said(write("delete_agent_data"))).toBe(D.erased("codex"));
    expect(
      said(
        write(
          "export_memories",
          { counts: { memories: 3 } },
          { agent_id: "*" },
        ),
      ),
    ).toBe(D.exported("記憶3件"));
    expect(said(write("delete_agent_data", {}, { agent_id: "*" }))).toBe(
      D.erased(WORDS.everyAgent),
    );
    expect(said(write("batch", { ops: { lock: 2, unlock: 1 } }))).toBe(
      "ロック2件、ロック解除1件",
    );
    expect(said(write("batch", { ops: { add: 2, delete: 1 } }))).toBe(
      "追加2件、削除1件",
    );
    expect(said(write("new_tool"))).toBe("new_tool");
  });

  it("tells from where to where records were copied or moved", () => {
    const other = { agent_id: "to", other_agent_id: "from" };
    expect(said(write("merge_memories", { mode: "copy" }, other))).toBe(
      D.copied("from", "to"),
    );
    expect(said(write("merge_memories", { mode: "move" }, other))).toBe(
      D.moved("from", "to"),
    );
    // The row that stays with the agent they went from.
    expect(
      said(
        write(
          "merge_memories",
          { mode: "move", moved_out: true },
          { agent_id: "from", other_agent_id: "to" },
        ),
      ),
    ).toBe(D.moved("from", "to"));
  });
});

it("counts the records that were filed, and not the folders", () => {
  // `n` is what the service counts: the records and the folders together.
  const organized = (refs: string[], n: number, detail: WriteDetail) => {
    const w = write("organize_folders", detail, { refs, n });
    return [said(w), writeEnd(w)];
  };
  expect(organized([], 2, { ops: { add: 2 } })).toEqual([
    D.folders("追加2件"),
    "",
  ]);
  expect(
    organized(["mem:1"], 2, { ops: { add: 1 }, filed: 1 as never }),
  ).toEqual([D.filed(1), "mem:1"]);
  expect(organized(["mem:1", "mem:2"], 3, { ops: { update: 1 } })).toEqual([
    D.filed(2),
    of(2),
  ]);
  const hundred = Array.from({ length: 100 }, (_, i) => `mem:${i}`);
  expect(
    organized(hundred, 125, { ops: { add: 5 }, refs_dropped: 20 }),
  ).toEqual([D.filed(120), of(120)]);

  // The page says what was done to the folders, apart from the records.
  const told = (refs: string[]) =>
    facts(
      write("organize_folders", { ops: { update: 1 } }, { refs, n: 2 }),
    ).find((f) => f.name === WORDS.facts.folderOps)?.value;
  expect(told(["mem:1"])).toBe("変更1件");
  expect(told([])).toBeUndefined();
});

it("names a write's record at its end, or how many there were", () => {
  expect(writeEnd(one("store", "今"))).toBe("mem:12");
  expect(writeEnd(write("batch", {}, { refs: ["mem:1", "mem:2"], n: 2 }))).toBe(
    of(2),
  );
  // One of the forty that were repaired has a reference.
  expect(writeEnd(write("check_health", {}, { refs: ["mem:1"], n: 40 }))).toBe(
    of(40),
  );
  expect(
    writeEnd(write("declare_associations", {}, { refs: ["mem:1"], n: 3 })),
  ).toBe("mem:1");
  expect(writeEnd(write("update_profile"))).toBe("");
  expect(writeEnd(write("delete_agent_data", {}, { n: 0 }))).toBe("");
});

it("puts rows under the days of this machine's time zone", () => {
  // The tests run in Tokyo, nine hours ahead: 15:00 is midnight there.
  const now = new Date("2026-12-25T03:00:00Z");
  const at = (at: string) => ({ ...recall("x"), at });
  const days = byDay(
    [
      at("2026-12-24T15:00:00Z"),
      at("2026-12-24T14:59:59Z"),
      at("2026-12-24T01:00:00Z"),
      at("2026-12-17T16:00:00Z"),
      at("2025-12-18T01:00:00Z"),
    ],
    now,
  );
  expect(days.map((d) => [d.day, d.rows.length])).toEqual([
    [WORDS.today, 1],
    [WORDS.yesterday, 2],
    ["12-18", 1],
    ["2025-12-18", 1],
  ]);
});

describe("the facts of a write", () => {
  const F = WORDS.facts;
  const shown = (w: WriteRow) =>
    Object.fromEntries(facts(w).map((f) => [f.name, f.value]));

  it("has the way in, and one it does not know as it is", () => {
    expect(shown(one("store", "今"))).toEqual({ [F.via]: WORDS.via.mcp });
    expect(shown({ ...one("store", "今"), via: "new" })[F.via]).toBe("new");
  });

  it("has the length before and after, a length of nothing too", () => {
    expect(
      shown(one("update_memory", "今", { chars_before: 0, chars_after: 1840 })),
    ).toMatchObject({ [F.chars]: "0 → 1,840" });
    expect(shown(write("update_profile", { chars_after: 64 }))[F.chars]).toBe(
      "64",
    );
  });

  it("has the lock before and after", () => {
    const { locked, unlocked } = WORDS;
    const lock = (tool: string, was_locked: boolean) =>
      shown(one(tool, "今", { was_locked }))[F.lock];
    expect(lock("lock_memory", false)).toBe(`${unlocked} → ${locked}`);
    expect(lock("lock_memory", true)).toBe(`${locked} → ${locked}`);
    expect(lock("unlock_memory", true)).toBe(`${locked} → ${unlocked}`);
    expect(shown(one("store", "今", { lock: true }))[F.lock]).toBe(
      WORDS.lockedToo,
    );
    expect(shown(one("store", "今", { lock: false }))[F.lock]).toBeUndefined();
  });

  it("has the lock that came with a store", () => {
    const { locked, unlocked } = WORDS;
    // What the service sends for one: the lock's own detail lands beside the store's.
    const lock = (detail: WriteDetail) =>
      shown(one("store", "今", { lock: true, ...detail }))[F.lock];
    expect(lock({ result: "stored", was_locked: false })).toBe(WORDS.lockedToo);
    // Nothing was stored: the lock went to the memory already there.
    expect(lock({ result: "skipped", was_locked: false })).toBe(
      `${unlocked} → ${locked}`,
    );
    expect(lock({ result: "skipped", was_locked: true })).toBe(
      `${locked} → ${locked}`,
    );
  });

  it("has the folder, what was declared beside, and what a batch did", () => {
    expect(
      shown(one("store", "今", { filed: true, associations: { entities: 2 } })),
    ).toMatchObject({
      [F.folder]: WORDS.filed,
      [F.declared]: "エンティティ2件",
    });
    // Beside a heading that does not say it.
    const w = one("store", "今", { ops: { add: 2 } });
    expect(shown(w)[F.ops]).toBe("追加2件");
  });

  it("has the counts, but not those its heading gives", () => {
    const counts = { memories: 11, skipped: 2 };
    expect(shown(write("merge_memories", { counts }))).toMatchObject({
      [F.counts]: amounts(counts),
      [F.skipped]: of(2),
    });
    const imported = shown(write("import_memories", { counts }));
    expect(imported[F.counts]).toBeUndefined();
    expect(imported[F.skipped]).toBe(of(2));
  });

  it("has what a record's own text only happens to say", () => {
    const text = `${WORDS.filed} ${of(2)} エンティティ2件`;
    const detail = { filed: true, associations: { entities: 2 } };
    expect(shown(one("store", text, detail))).toMatchObject({
      [F.folder]: WORDS.filed,
      [F.declared]: "エンティティ2件",
    });
    // The two that were skipped are not of the twelve in the heading.
    const counts = { memories: 12, skipped: 2 };
    expect(shown(write("import_memories", { counts }))[F.skipped]).toBe(of(2));
  });

  it("leaves out what was declared or done where its heading says all of it", () => {
    const declared = (associations: Record<string, number>) =>
      shown(write("declare_associations", { associations }))[F.declared];
    expect(declared({ entities: 2, retracted: 0 })).toBeUndefined();
    expect(declared({ entities: 2, retracted: 1 })).toBe(
      "エンティティ2件、取り消し1件",
    );
    expect(shown(write("batch", { ops: { add: 2 } }))[F.ops]).toBeUndefined();
    const counts = { memories: 3 };
    expect(
      shown(write("export_memories", { counts }))[F.counts],
    ).toBeUndefined();
  });

  it("has each check that repaired something by its name", () => {
    expect(
      facts(write("check_health", { checks: { orphans: 2 } })),
    ).toContainEqual({ name: "orphans", value: of(2), id: true });
    const known = facts(
      write("check_health", {
        checks: { vector_index: 1, future_timestamp: 2 },
      }),
    );
    for (const check of ["vector_index", "future_timestamp"])
      expect(known).toContainEqual({
        name: checkName(check),
        value: of(check === "vector_index" ? 1 : 2),
        id: false,
      });
    expect(checkName("vector_index")).not.toBeNull();
    expect(checkName("future_timestamp")).toBe(
      W.health.findings.future_timestamp,
    );
  });
});

it("says what a write's page must not leave to be guessed", () => {
  expect(notes(one("update_memory", "今"))).toEqual([WORDS.notKept]);
  expect(notes(one("delete_memory", null))).toEqual([WORDS.gone]);
  expect(notes(one("delete_episode", null))).toEqual([WORDS.gone]);
  expect(notes(one("store", "今", { result: "stored" }))).toEqual([]);
  expect(
    notes(one("store", "今", { result: "skipped", truncated: true })),
  ).toEqual([WORDS.sameExists, WORDS.truncated]);
});

it("tells how many records a write leaves without a number", () => {
  expect(unnamed(write("batch"))).toBe(0);
  expect(unnamed(write("batch", { refs_dropped: 7 }))).toBe(7);
  expect(unnamed(write("batch", { refs_dropped: true }))).toBeNull();

  // A repair counts what it cannot name, and says so nowhere else.
  for (const tool of ["check_health", "deep_check"]) {
    expect(unnamed(write(tool, {}, { refs: ["mem:5"], n: 40 }))).toBe(39);
    expect(unnamed(write(tool, {}, { refs: ["mem:5"], n: 1 }))).toBe(0);
  }
  const refs = Array.from({ length: 100 }, (_, i) => `mem:${i}`);
  expect(
    unnamed(write("check_health", { refs_dropped: 40 }, { refs, n: 170 })),
  ).toBe(70);
  // An import counts entities and folders too, which are not records without a number.
  expect(unnamed(write("import_memories", {}, { refs: ["mem:1"], n: 9 }))).toBe(
    0,
  );
});

it("cuts a heading, and knows a text that says no more than its start", () => {
  expect(cutTitle("a".repeat(72))).toBe("a".repeat(72));
  expect(cutTitle("a".repeat(73))).toBe(`${"a".repeat(71)}…`);
  expect(sameText("一行目 二行目", "一行目\n\n二行目\n")).toBe(true);
  expect(sameText("一行目…", "一行目\n二行目")).toBe(false);
});

it("writes a time in whole milliseconds", () => {
  expect(took(1264.8)).toBe("1,265 ms");
});

it("counts in English with a singular", () => {
  const { counted, done, count } = en.history;
  expect([counted.entities(1), counted.entities(1200), count(1)]).toEqual([
    "1 entity",
    "1,200 entities",
    "1 item",
  ]);
  expect([done.filed(1), done.retracted(2), done.repaired(0)]).toEqual([
    "Organized 1 record",
    "Withdrew 2 registrations",
    "Repair",
  ]);
  // The amounts are told in the order of the words.
  expect(Object.keys(counted)).toEqual(Object.keys(WORDS.counted));
});
