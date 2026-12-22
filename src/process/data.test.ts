import { describe, expect, it } from "vitest";
import {
  type Act,
  type Control,
  chosen,
  failure,
  ordered,
  pressed,
  type Store,
  SWORD,
  serviceControls,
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
  held: false,
  holdable: true,
  startable: true,
  act: null,
  ...more,
});
const act = (verb: Act["verb"], stage: Act["stage"]): Act => ({ verb, stage });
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

  it("reads 停止中 for a store kept stopped: state paused, whose mark is the ring", () => {
    const s = store("/a.db", { held: true });
    expect(serviceState(s)).toBe("paused");
    expect(SWORD[serviceState(s)]).toBe("停止中");
  });

  it("reads 実行中 when a service runs for a store kept stopped", () => {
    const s = store("/a.db", { held: true, running: true });
    expect(serviceState(s)).toBe("running");
  });

  it("reads 起動中 while the app starts it, until it runs", () => {
    const starting = { act: act("start", "doing") };
    for (const held of [true, false]) {
      const s = store("/a.db", { held, ...starting });
      expect(SWORD[serviceState(s)]).toBe("起動中");
    }
    expect(serviceState(store("/a.db", { running: true, ...starting }))).toBe(
      "running",
    );
    // A start that failed is over, and stopping it is not starting it.
    for (const a of [act("start", "failed"), act("hold", "doing")]) {
      expect(serviceState(store("/a.db", { held: true, act: a }))).toBe(
        "paused",
      );
      expect(serviceState(store("/a.db", { act: a }))).toBe("stopped");
    }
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

describe("the service's buttons", () => {
  const both = { hold: true, start: true };
  const labels = (controls: Control[]) =>
    controls.map((c) => (c.disabled ? `(${c.label})` : c.label));

  it("are the prototype's for each state", () => {
    const of = (more: Partial<Store>) =>
      labels(serviceControls(store("/a.db", more), both));
    expect(of({ running: true })).toEqual(["一時停止", "停止"]);
    expect(of({})).toEqual(["起動", "停止"]);
    expect(of({ held: true })).toEqual(["起動"]);
    expect(of({ act: act("start", "doing") })).toEqual([]);
  });

  it("do what they say", () => {
    const of = (more: Partial<Store>) =>
      serviceControls(store("/a.db", more), both).map((c) => [
        c.label,
        c.verb,
        SWORD[c.to],
      ]);
    expect(of({ running: true })).toEqual([
      ["一時停止", "pause", "一時停止中"],
      ["停止", "hold", "停止中"],
    ]);
    expect(of({ held: true })).toEqual([["起動", "start", "実行中"]]);
  });

  it("offer the pause alone with a CPersona that neither holds nor starts", () => {
    const of = (more: Partial<Store>) =>
      labels(
        serviceControls(store("/a.db", more), { hold: false, start: false }),
      );
    expect(of({ running: true })).toEqual(["一時停止", "(停止)"]);
    expect(of({})).toEqual(["(起動)", "(停止)"]);
    expect(of({ held: true })).toEqual(["(起動)"]);
  });

  it("offer neither what CPersona would refuse for this store", () => {
    const s = store("/new.db", { holdable: false, startable: false });
    expect(labels(serviceControls(s, both))).toEqual(["(起動)", "(停止)"]);
    const noted = store("/new.db", { holdable: false });
    expect(labels(serviceControls(noted, both))).toEqual(["起動", "(停止)"]);
  });

  it("wait while the app is at work on the service, and come back after", () => {
    const of = (a: Act) =>
      labels(serviceControls(store("/a.db", { running: true, act: a }), both));
    expect(of(act("hold", "doing"))).toEqual(["(一時停止)", "(停止)"]);
    expect(of(act("hold", "failed"))).toEqual(["一時停止", "停止"]);
  });
});

describe("what the app does to a service", () => {
  it("is what was pressed, over what the last look said", () => {
    const s = store("/a.db", { act: act("hold", "failed") });
    expect(pressed(s, "start").act).toEqual(act("start", "doing"));
    expect(pressed(s, undefined)).toBe(s);
  });

  it("is said in one line when it was not done", () => {
    expect(failure(act("pause", "failed"))).toBe("一時停止できませんでした。");
    expect(failure(act("hold", "failed"))).toBe("停止できませんでした。");
    expect(failure(act("start", "failed"))).toBe("起動できませんでした。");
    expect(failure(act("pause", "busy"))).toBe(
      "ベクトルの埋め込み中は一時停止できません。",
    );
    expect(failure(act("pause", "doing"))).toBeNull();
    expect(failure(null)).toBeNull();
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
