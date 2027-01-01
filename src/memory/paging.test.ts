import { describe, expect, it } from "vitest";
import type { MemoryRow } from "../api";
import { appendPage, renewRows } from "./paging";

const row = (id: number, snippet = `memory ${id}`): MemoryRow => ({
  id,
  agent_id: "claude-code",
  project_id: "",
  channel: "",
  timestamp: "2026-12-20T10:00:00Z",
  snippet,
  recall_count: 0,
  locked: false,
});
const ids = (rows: MemoryRow[]) => rows.map((r) => r.id);

describe("appendPage", () => {
  it("puts the next page after the rows already shown", () => {
    expect(ids(appendPage([row(9), row(8)], [row(7), row(6)]))).toEqual([
      9, 8, 7, 6,
    ]);
  });

  it("shows a memory once when the store's order moved between pages", () => {
    // A new memory was stored after the first page: the second page starts one row early.
    const shown = [row(9), row(8), row(7)];
    const next = [row(7, "again"), row(6), row(5)];
    const rows = appendPage(shown, next);
    expect(ids(rows)).toEqual([9, 8, 7, 6, 5]);
    expect(rows[2].snippet).toBe("memory 7");
  });

  it("adds nothing when the page holds only rows already shown", () => {
    const shown = [row(3), row(2)];
    expect(appendPage(shown, [row(2)])).toEqual(shown);
  });
});

describe("renewRows", () => {
  const rows = (...of: number[]) => of.map((id) => row(id));

  it("puts what is new first, and keeps what comes after the page", () => {
    const shown = rows(9, 8, 7, 6, 5);
    const page = [row(10), row(9, "changed"), row(8)];
    const now = renewRows(shown, page);
    expect(ids(now)).toEqual([10, 9, 8, 7, 6, 5]);
    expect(now[1].snippet).toBe("changed");
  });

  it("leaves out what the page does not have any more", () => {
    expect(ids(renewRows(rows(9, 8, 7, 6), rows(8, 7)))).toEqual([8, 7, 6]);
    expect(renewRows(rows(9), [])).toEqual([]);
  });

  it("begins anew where the page does not reach what was shown", () => {
    expect(ids(renewRows(rows(3, 2), rows(9, 8)))).toEqual([9, 8]);
  });
});
