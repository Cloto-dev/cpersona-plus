import { describe, expect, it } from "vitest";
import { W } from "../words";
import {
  appendRows,
  type HistoryRow,
  isHistory,
  KINDS,
  kindOf,
  listQuery,
  NO_FILTER,
  showsRecalls,
} from "./data";

const WORDS = W.history;

const row = (kind: "recall" | "write", id: number, tool = "store") =>
  ({ kind, id, tool }) as HistoryRow;

describe("the query of a page", () => {
  it("asks for both kinds, and for nothing that is not set", () => {
    expect(listQuery(NO_FILTER)).toEqual({ kind: "all", limit: "50" });
    expect(listQuery({ q: "  ", kind: "write", agent: "" })).toEqual({
      kind: "write",
      limit: "50",
    });
  });

  it("names the tools of a kind, the agent, the words and the page", () => {
    expect(
      listQuery({ q: " mem:12 ", kind: "lock", agent: "codex" }, "c1", 10),
    ).toEqual({
      kind: "write",
      tool: "lock_memory,unlock_memory",
      agent: "codex",
      q: "mem:12",
      before: "c1",
      limit: "10",
    });
  });

  it("asks for the recalls in the way that tells what is recorded", () => {
    expect(listQuery({ ...NO_FILTER, kind: "recall" })).toEqual({
      kind: "all",
      tool: "recall,reconstruct",
      limit: "50",
    });
  });
});

it("has a kind for every tool that writes, once", () => {
  const tools = KINDS.filter((k) => k.id !== "recall").flatMap((k) => k.tools);
  expect([...tools].sort()).toEqual(
    [
      "store",
      "update_memory",
      "delete_memory",
      "lock_memory",
      "unlock_memory",
      "archive_episode",
      "delete_episode",
      "update_profile",
      "declare_associations",
      "organize_folders",
      "import_memories",
      "merge_memories",
      "delete_agent_data",
      "export_memories",
      "check_health",
      "deep_check",
      "batch",
    ].sort(),
  );
});

it("tells a row's kind, and an unknown tool by its own name", () => {
  expect(kindOf(row("recall", 1, "reconstruct"))).toEqual({
    word: WORDS.kinds.recall,
    effect: "recall",
  });
  expect(kindOf(row("write", 1, "store")).effect).toBe("add");
  expect(kindOf(row("write", 1, "unlock_memory")).word).toBe(
    WORDS.tools.unlock_memory,
  );
  expect(kindOf(row("write", 1, "delete_episode"))).toEqual({
    word: WORDS.kinds.delete,
    effect: "remove",
  });
  expect(kindOf(row("write", 1, "new_tool")).word).toBe("new_tool");
});

it("keeps a recall and a write of one number apart, and a row once", () => {
  const shown = [row("recall", 5), row("write", 5)];
  expect(
    appendRows(shown, [row("write", 5), row("recall", 4), row("write", 4)]).map(
      (r) => `${r.kind}${r.id}`,
    ),
  ).toEqual(["recall5", "write5", "recall4", "write4"]);
});

it("knows an older service by what it leaves out", () => {
  expect(isHistory({ rows: [] })).toBe(false);
  expect(
    isHistory({ rows: [], recording: { recalls: false, writes: true } }),
  ).toBe(true);
});

it("has recalls in the list of everything and of recalls alone", () => {
  expect(showsRecalls(NO_FILTER)).toBe(true);
  expect(showsRecalls({ ...NO_FILTER, kind: "recall" })).toBe(true);
  expect(showsRecalls({ ...NO_FILTER, kind: "write" })).toBe(false);
  expect(showsRecalls({ ...NO_FILTER, kind: "store" })).toBe(false);
});
