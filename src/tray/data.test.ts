import { describe, expect, it } from "vitest";
import type { Store, Stores } from "../process/data";
import { panel, selected } from "./data";

const store = (path: string, more: Partial<Store> = {}): Store => ({
  path,
  version: null,
  running: false,
  started_at: null,
  last_used: null,
  ...more,
});
const found = (stores: Store[], more: Partial<Stores> = {}): Stores => ({
  home: "/home/someone",
  stores,
  reading: null,
  memories: null,
  ...more,
});

const older = store("/home/someone/older.db", {
  running: true,
  started_at: 10,
});
const newer = store("/home/someone/newer.db", {
  running: true,
  started_at: 20,
});

describe("the store the panel is about", () => {
  it("is the one the memory screens read, not the one that started last", () => {
    expect(selected(found([older, newer], { reading: older.path }))).toBe(
      older,
    );
  });

  it("is the one used last while no service runs", () => {
    const a = store("/a.db", { last_used: "2026-12-19T10:00:00+00:00" });
    const b = store("/b.db", { last_used: "2026-12-20T10:00:00+00:00" });
    expect(selected(found([a, b]))).toBe(b);
  });

  it("is none when none is listed", () => {
    expect(selected(found([]))).toBeNull();
  });
});

describe("what the panel says", () => {
  it("has the path and the count of the store that is read", () => {
    const answer = found([older, newer], {
      reading: older.path,
      memories: 1234,
    });
    expect(panel(answer, true)).toEqual({
      state: "running",
      path: "~/older.db",
      memories: "1,234件",
    });
  });

  it("counts an empty store as 0件", () => {
    const answer = found([older], { reading: older.path, memories: 0 });
    expect(panel(answer, true).memories).toBe("0件");
  });

  it("keeps the count's row while it is read, and drops it when it was not", () => {
    const answer = found([older], { reading: older.path });
    expect(panel(answer, false).memories).toBe("");
    expect(panel(answer, true).memories).toBeNull();
  });

  it("gives no count for a store whose service does not run", () => {
    // A count that came for a store that is not the one shown is not shown with it.
    const paused = store("/home/someone/a.db");
    for (const answer of [
      found([paused]),
      found([paused], { memories: 1234 }),
      found([paused], { memories: 1234, reading: "/home/someone/b.db" }),
    ])
      expect(panel(answer, true)).toEqual({
        state: "stopped",
        path: "~/a.db",
        memories: null,
      });
  });

  it("gives no count beside another running store's path", () => {
    // The service that was read named no store, so none is known to be read.
    expect(panel(found([newer], { memories: 1234 }), true).memories).toBeNull();
  });

  it("names no state and no store when there is none", () => {
    expect(panel(found([]), true)).toEqual({
      state: null,
      path: null,
      memories: null,
    });
  });
});
