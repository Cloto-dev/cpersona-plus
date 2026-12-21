import { describe, expect, it } from "vitest";
import {
  chosen,
  ordered,
  type Store,
  SWORD,
  serviceDescription,
  serviceState,
  shortPath,
} from "./data";

const store = (path: string, more: Partial<Store> = {}): Store => ({
  path,
  version: null,
  running: false,
  started_at: null,
  last_used: null,
  ...more,
});
const paths = (stores: Store[]) => stores.map((s) => s.path);

describe("the service's state", () => {
  it("reads 実行中 while the service answers", () => {
    const s = store("/a.db", { running: true, version: "2.7.0b1" });
    expect(serviceState(s)).toBe("running");
    expect(SWORD[serviceState(s)]).toBe("実行中");
  });

  it("reads 一時停止中 when it does not: state stopped, whose mark is the bars", () => {
    // The general words would name the held stop instead.
    const s = store("/a.db");
    expect(serviceState(s)).toBe("stopped");
    expect(SWORD[serviceState(s)]).toBe("一時停止中");
  });

  it("gives the version only while the service runs", () => {
    expect(
      serviceDescription(store("/a.db", { running: true, version: "2.7.0b1" })),
    ).toBe("バージョン2.7.0b1");
    // A record left behind still names the version that ran; the next start may not.
    expect(
      serviceDescription(store("/a.db", { version: "2.7.0b1" })),
    ).toBeNull();
    expect(serviceDescription(store("/a.db", { running: true }))).toBeNull();
  });
});

describe("shortPath", () => {
  it("writes the home folder as ~", () => {
    expect(shortPath("/Users/a/data/cpersona.db", "/Users/a")).toBe(
      "~/data/cpersona.db",
    );
    expect(shortPath("/Users/a/x.db", "/Users/a/")).toBe("~/x.db");
  });

  it("leaves a path that only starts with the same letters", () => {
    expect(shortPath("/Users/ab/x.db", "/Users/a")).toBe("/Users/ab/x.db");
    expect(shortPath("/srv/x.db", "/Users/a")).toBe("/srv/x.db");
  });
});

describe("ordered", () => {
  it("puts running services first, the last started first, then the last used", () => {
    const list = [
      store("/used-early.db", { last_used: "2026-12-01T00:00:00+00:00" }),
      store("/run-early.db", { running: true, started_at: 100 }),
      store("/left.db", { started_at: 500 }),
      // A store an AI app's settings name, not opened by any server yet.
      store("/new.db"),
      store("/used-late.db", { last_used: "2026-12-20T00:00:00+00:00" }),
      store("/run-late.db", { running: true, started_at: 200 }),
    ];
    expect(paths(ordered(list))).toEqual([
      "/run-late.db",
      "/run-early.db",
      "/used-late.db",
      "/used-early.db",
      "/left.db",
      "/new.db",
    ]);
  });
});

describe("chosen", () => {
  const list = [store("/a.db"), store("/b.db")];

  it("keeps the store picked while it is listed", () => {
    expect(chosen(list, "/b.db")?.path).toBe("/b.db");
  });

  it("falls back to the first when the picked store is gone, and to none", () => {
    expect(chosen(list, "/gone.db")?.path).toBe("/a.db");
    expect(chosen([], "/a.db")).toBeNull();
  });
});
