import { describe, expect, it } from "vitest";
import {
  type Act,
  behind,
  type Control,
  chosen,
  type Embedding,
  embeddingRow,
  failure,
  looked,
  memoryText,
  notStarted,
  ordered,
  pressed,
  type Screen,
  type Store,
  SWORD,
  serviceControls,
  serviceLine,
  serviceRow,
  serviceState,
  serviceWord,
  shortPath,
} from "./data";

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
const server = (more: Partial<Embedding> = {}): Embedding => ({
  running: false,
  version: null,
  memory: null,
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

  it("reads 待機中 when it does not: state stopped, whose mark is the bars", () => {
    const s = store("/a.db");
    expect(serviceState(s)).toBe("stopped");
    expect(SWORD[serviceState(s)]).toBe("待機中");
  });

  it("reads 待機中 for an embedding server that does not run, however it stopped", () => {
    for (const a of [null, act("pause", "doing"), act("pause", "failed")]) {
      const stopped = server({ act: a });
      expect(SWORD[serviceState(stopped)]).toBe("待機中");
      expect(SWORD[serviceState({ ...stopped, running: true })]).toBe("実行中");
    }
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

  it("has the version in its line only while the service runs", () => {
    const line = (more: Partial<Store>) => serviceLine(store("/a.db", more));
    expect(line({ running: true, version: "2.7.0b1" })).toBe(
      "実行中、バージョン2.7.0b1",
    );
    expect(line({ running: true })).toBe("実行中");
    // A record left behind still names the version that ran; the next start may not.
    expect(line({ version: "2.7.0b1" })).toBe(
      "待機中、次に記憶を使用する時に自動で起動します",
    );
  });

  it("says in its line what the wait and the stop mean, where that is so", () => {
    const line = (more: Partial<Store>) => serviceLine(store("/a.db", more));
    expect(line({ held: true })).toBe(
      "停止中、起動するまでAIアプリから記憶を使用できません",
    );
    expect(line({ act: act("start", "doing") })).toBe("起動中");
    // No AI app starts it at its next use.
    expect(line({ old: true })).toBe("未起動");
  });

  it("does not say of the embedding server that a memory starts it", () => {
    const waits = server({ version: "0.10.0" });
    expect(serviceLine(waits)).toBe("待機中");
    expect(serviceLine({ ...waits, running: true })).toBe(
      "実行中、バージョン0.10.0",
    );
  });

  it("says what the stop of the embedding server means for the search", () => {
    const held = server({ held: true });
    expect(SWORD[serviceState(held)]).toBe("停止中");
    expect(serviceLine(held)).toBe(
      "停止中、起動するまで検索はキーワード検索のみです",
    );
    const starting = { ...held, act: act("start", "doing") };
    expect(serviceLine(starting)).toBe("起動中");
  });

  it("has the memory in its line after the version, only while it runs", () => {
    const memory = 1.4 * 1024 ** 3;
    const known = { running: true, version: "0.9.3", memory };
    for (const of of [store("/a.db", known), server(known)]) {
      expect(serviceLine(of)).toBe("実行中、バージョン0.9.3、メモリ1.4GB");
      expect(serviceLine({ ...of, version: null })).toBe("実行中、メモリ1.4GB");
      expect(serviceLine({ ...of, memory: null })).toBe(
        "実行中、バージョン0.9.3",
      );
      expect(serviceLine({ ...of, running: false })).not.toContain("メモリ");
    }
  });

  it("writes memory in whole MB, and with one decimal from 1GB on", () => {
    const mb = 1024 ** 2;
    expect(
      [270, 270.4, 270.6, 1000, 1023, 1023.6, 1024, 1484, 10240].map((n) =>
        memoryText(n * mb),
      ),
    ).toEqual([
      "270MB",
      "270MB",
      "271MB",
      "1000MB",
      "1023MB",
      "1.0GB",
      "1.0GB",
      "1.4GB",
      "10.0GB",
    ]);
  });
});

describe("the service's buttons", () => {
  const both = { hold: true, start: true };
  const labels = (controls: Control[]) =>
    controls.map((c) => (c.disabled ? `(${c.label})` : c.label));

  it("come with the most wanted first, for each state", () => {
    const of = (more: Partial<Store>) =>
      labels(serviceControls(store("/a.db", more), both));
    expect(of({ running: true })).toEqual(["停止", "一時停止"]);
    expect(of({})).toEqual(["起動", "停止"]);
    expect(of({ held: true })).toEqual(["起動"]);
    for (const held of [true, false])
      expect(of({ held, act: act("start", "doing") })).toEqual(["(起動)"]);
  });

  it("do what they say", () => {
    const of = (more: Partial<Store>) =>
      serviceControls(store("/a.db", more), both).map((c) => [
        c.label,
        c.verb,
        SWORD[c.to],
      ]);
    expect(of({ running: true })).toEqual([
      ["停止", "hold", "停止中"],
      ["一時停止", "pause", "待機中"],
    ]);
    expect(of({ held: true })).toEqual([["起動", "start", "実行中"]]);
  });

  it("offer the pause alone with a CPersona that neither holds nor starts", () => {
    const of = (more: Partial<Store>) =>
      labels(
        serviceControls(store("/a.db", more), { hold: false, start: false }),
      );
    expect(of({ running: true })).toEqual(["一時停止"]);
    expect(of({})).toEqual([]);
    expect(of({ held: true })).toEqual([]);
  });

  it("offer neither what CPersona would refuse for this store", () => {
    const s = store("/new.db", { holdable: false, startable: false });
    expect(labels(serviceControls(s, both))).toEqual([]);
    const noted = store("/new.db", { holdable: false });
    expect(labels(serviceControls(noted, both))).toEqual(["起動"]);
  });

  it("do not offer to stop what could not be started again from here", () => {
    const of = (more: Partial<Store>) =>
      labels(
        serviceControls(store("/a.db", { startable: false, ...more }), both),
      );
    expect(of({})).toEqual([]);
    expect(of({ running: true })).toEqual(["停止", "一時停止"]);
  });

  it("stay but wait while the app is at work on the service", () => {
    const of = (a: Act) =>
      labels(serviceControls(store("/a.db", { running: true, act: a }), both));
    expect(of(act("hold", "doing"))).toEqual(["(停止)", "(一時停止)"]);
    expect(of(act("hold", "failed"))).toEqual(["停止", "一時停止"]);
  });
});

describe("the embedding server's row", () => {
  const both = { hold: true, start: true };
  const neither = { hold: false, start: false };
  const fine = { needed: false, damaged: false, outdated: false };
  const labels = (of: Embedding, verbs = both) =>
    serviceControls(of, verbs).map((c) => c.label);
  const row = (of: Embedding, own = fine) => embeddingRow(of, both, own);

  it("has the buttons of a store's service, in every state", () => {
    for (const more of [
      { running: true },
      {},
      { held: true },
      { held: true, act: act("start", "doing") },
      { running: true, held: true },
      { running: true, act: act("hold", "doing") },
    ])
      expect(serviceControls(server(more), both)).toEqual(
        serviceControls(store("/a.db", more), both),
      );
    expect(labels(server({ running: true }))).toEqual(["停止", "一時停止"]);
    expect(labels(server())).toEqual(["起動", "停止"]);
    expect(labels(server({ held: true }))).toEqual(["起動"]);
  });

  it("offers the pause alone where CPersona has no command for it", () => {
    const old = { holdable: false, startable: false };
    // One that can hold a store's service need not be able to hold this one.
    for (const verbs of [both, neither]) {
      expect(labels(server({ ...old, running: true }), verbs)).toEqual([
        "一時停止",
      ]);
      expect(labels(server(old), verbs)).toEqual([]);
    }
  });

  it("warns of a server that runs although it is kept stopped, as for a store", () => {
    const left = server({ running: true, held: true });
    expect(row(left)).toEqual({
      line: "停止の設定が残っているため一部のAIアプリで使用できません",
      warn: true,
      way: null,
    });
    expect(labels(left)).toEqual(["起動", "停止"]);
    expect(row({ ...left, act: act("hold", "doing") }).warn).toBe(false);
  });

  it("says nothing is wrong with one that waits or is kept stopped", () => {
    const outdated = { needed: true, damaged: false, outdated: true };
    for (const own of [fine, outdated])
      for (const of of [
        server(),
        server({ held: true }),
        server({ startable: false }),
      ])
        expect(row(of, own)).toEqual({
          line: serviceLine(of),
          warn: false,
          way: null,
        });
  });

  it("leads on from one kept stopped that the app's CPersona cannot start", () => {
    const stuck = server({ held: true, startable: false });
    expect(row(stuck, { ...fine, outdated: true })).toEqual({
      line: "CPersonaのバージョンが古いため起動と停止ができません",
      warn: true,
      way: "update",
    });
    expect(row(stuck, { ...fine, needed: true })).toEqual({
      line: "セットアップが未完了のため起動できません",
      warn: true,
      way: "setup",
    });
    // Nothing in the app helps, or its CPersona has yet to say.
    expect(row(stuck).warn).toBe(false);
  });

  it("says what came of the last act in the place of the state", () => {
    const failed = server({ held: true, act: act("start", "failed") });
    expect(row(failed)).toEqual({
      line: "起動に失敗しました",
      warn: true,
      way: null,
    });
    // Also where something else is wrong, whose way out stays.
    const stuck = { ...failed, startable: false };
    expect(row(stuck, { ...fine, outdated: true })).toEqual({
      line: "起動に失敗しました",
      warn: true,
      way: "update",
    });
    const busy = server({ running: true, act: act("pause", "busy") });
    expect(row(busy).line).toBe(
      "埋め込みの追加中のため一時停止できませんでした",
    );
  });
});

describe("a service of an older CPersona", () => {
  const both = { hold: true, start: true };
  const neither = { hold: false, start: false };
  const fine = { needed: false, damaged: false, outdated: false };
  const older = store("/a.db", { running: true, behind: true });
  const way = (
    s: Store,
    verbs: typeof both,
    own: typeof fine,
  ): string | undefined => {
    const said = behind(s, verbs, own);
    return said?.way;
  };

  it("is replaced by what the app can do about it", () => {
    expect(way(older, both, fine)).toBe("renew");
    // The one the app set up is the older one itself, or does not start one.
    for (const verbs of [both, neither])
      expect(way(older, verbs, { ...fine, outdated: true })).toBe("update");
    expect(way(older, neither, { ...fine, needed: true })).toBe("setup");
    const unknown = { ...older, startable: false };
    expect(way(unknown, both, fine)).toBe("connections");
    for (const s of [older, unknown])
      expect(behind(s, both, fine)?.why).toBe(
        "バージョンが古いため一部機能を使用できません",
      );
  });

  it("is not told of where there is none", () => {
    for (const more of [{ behind: false }, { running: false }])
      expect(behind({ ...older, ...more }, both, fine)).toBeNull();
    const failed = { ...older, act: act("start", "failed") };
    expect(way(failed, both, fine)).toBe("renew");
  });
});

describe("a service that cannot be started from here", () => {
  const both = { hold: true, start: true };
  const neither = { hold: false, start: false };
  const fine = { needed: false, damaged: false, outdated: false };
  const unset = { ...fine, needed: true };
  const broken = { ...unset, damaged: true };
  const unknown = { startable: false, last_used: "2026-12-01T00:00:00+00:00" };

  it("says that the setup has to be done, or repairs it", () => {
    for (const more of [{}, { held: true }, unknown]) {
      const s = store("/a.db", more);
      expect(notStarted(s, neither, unset)).toEqual({
        why: "セットアップが未完了のため起動できません",
        way: "setup",
      });
      expect(notStarted(s, neither, broken)).toEqual({
        why: "インストールしたCPersonaの起動に失敗しました",
        way: "setup",
      });
    }
  });

  it("is no problem where CPersona only does not know how, as its next use does", () => {
    for (const last_used of [unknown.last_used, null]) {
      const s = store("/a.db", { ...unknown, last_used });
      expect(notStarted(s, both, fine)).toBeNull();
      expect(serviceRow(s, both, fine)).toEqual({
        line: "待機中、次に記憶を使用する時に自動で起動します",
        warn: false,
        way: null,
      });
    }
  });

  it("says that the CPersona is to be replaced, where that is too old to start one", () => {
    const outdated = { ...fine, outdated: true };
    for (const more of [{}, { held: true }, { old: true }])
      expect(notStarted(store("/a.db", more), neither, outdated)).toEqual({
        why: "CPersonaのバージョンが古いため起動と停止ができません",
        way: "update",
      });
    // Neither would the newer one start a store it knows no settings of.
    const unknown = store("/a.db", {
      startable: false,
      last_used: "2026-12-20",
    });
    expect(notStarted(unknown, neither, outdated)).toBeNull();
    expect(notStarted({ ...unknown, old: true }, neither, outdated)?.way).toBe(
      "connections",
    );
    // One that runs although it is kept stopped is told of elsewhere.
    const left = store("/a.db", { running: true, held: true });
    expect(notStarted(left, neither, outdated)).toBeNull();
    // An older one that can says nothing of it.
    expect(notStarted(store("/a.db"), both, outdated)).toBeNull();
  });

  it("says that nothing starts it, where only an old CPersona opens the store", () => {
    const old = store("/a.db", { old: true });
    const why = {
      why: "AIアプリのCPersonaが2.7未満のため自動で起動しません",
      way: "connections",
    };
    // Whether it can be started from here or not.
    expect(notStarted(old, both, fine)).toEqual(why);
    expect(notStarted({ ...old, startable: false }, both, fine)).toEqual(why);
    expect(notStarted(old, neither, fine)).toEqual(why);
    // Nor where the setup still has something to do but the service can be started.
    const settingUp = { ...old, startable: false };
    expect(notStarted(settingUp, both, unset)).toEqual(why);
    expect(serviceWord(old)).toBe("未起動");
    // Switching takes the setup first.
    expect(notStarted(old, neither, unset)?.way).toBe("setup");
    // One that runs, that the user keeps stopped or that is being started is told as any.
    expect(notStarted({ ...old, running: true }, both, fine)).toBeNull();
    expect(notStarted({ ...old, held: true }, both, fine)).toBeNull();
    expect(serviceWord({ ...old, running: true })).toBe("実行中");
    expect(serviceWord({ ...old, held: true })).toBe("停止中");
    expect(serviceWord(store("/a.db"))).toBe("待機中");
    const starting = { ...old, act: act("start", "doing") };
    expect(notStarted(starting, both, fine)).toBeNull();
    expect(serviceWord(starting)).toBe("起動中");
  });

  it("says nothing where it can be started, runs, or is not known yet", () => {
    expect(notStarted(store("/a.db"), both, fine)).toBeNull();
    // The setup is done, and its CPersona has yet to say what it can.
    expect(notStarted(store("/a.db"), neither, fine)).toBeNull();
    expect(notStarted(store("/a.db", { running: true }), neither, unset)).toBe(
      null,
    );
    const starting = store("/a.db", { ...unknown, act: act("start", "doing") });
    expect(notStarted(starting, neither, unset)).toBeNull();
  });
});

describe("a service that runs although its store is kept stopped", () => {
  const both = { hold: true, start: true };
  const neither = { hold: false, start: false };
  const fine = { needed: false, damaged: false, outdated: false };
  const left = store("/a.db", { running: true, held: true });
  const labels = (s: Store, verbs: typeof both) =>
    serviceControls(s, verbs).map((c) => [c.label, c.verb, c.disabled]);

  it("says that some AI apps are refused, and can be started, which lifts the hold", () => {
    expect(serviceRow(left, both, fine)).toEqual({
      line: "停止の設定が残っているため一部のAIアプリで使用できません",
      warn: true,
      way: null,
    });
    expect(labels(left, both)).toEqual([
      ["起動", "start", false],
      ["停止", "hold", false],
    ]);
  });

  it("keeps the pause where CPersona cannot start it", () => {
    expect(serviceRow(left, neither, fine).warn).toBe(true);
    expect(labels(left, neither)).toEqual([["一時停止", "pause", false]]);
  });

  it("is not told while the app holds or starts it, nor of any other store", () => {
    const warns = (s: Store) => serviceRow(s, both, fine).warn;
    for (const verb of ["hold", "start"] as const) {
      const s = { ...left, act: act(verb, "doing") };
      expect(warns(s)).toBe(false);
      // One that failed leaves it as it was.
      const failed = { ...left, act: act(verb, "failed") };
      expect(labels(failed, both)).toEqual(labels(left, both));
    }
    // A stop that is done reads the same for a moment.
    expect(labels({ ...left, act: act("hold", "doing") }, both)).toEqual([
      ["停止", "hold", true],
      ["一時停止", "pause", true],
    ]);
    // The button that was pressed stays in its place.
    expect(labels({ ...left, act: act("start", "doing") }, both)).toEqual([
      ["起動", "start", true],
      ["停止", "hold", true],
    ]);
    expect(warns(store("/a.db", { running: true }))).toBe(false);
    expect(warns(store("/a.db", { held: true }))).toBe(false);
  });
});

describe("the line of the service's row", () => {
  const both = { hold: true, start: true };
  const fine = { needed: false, damaged: false, outdated: false };
  const row = (more: Partial<Store>) =>
    serviceRow(store("/a.db", more), both, fine);
  const all = { running: true, behind: true, held: true };

  it("tells of the first problem alone, and keeps the way out of the others", () => {
    const failed = { act: act("hold", "failed") };
    expect(row({ ...all, ...failed })).toEqual({
      line: "停止に失敗しました",
      warn: true,
      way: "renew",
    });
    expect(row(all)).toEqual({
      line: "バージョンが古いため一部機能を使用できません",
      warn: true,
      way: "renew",
    });
    expect(row({ ...failed, old: true })).toEqual({
      line: "停止に失敗しました",
      warn: true,
      way: "connections",
    });
  });

  it("calls a failed start a failed update only while the older service still runs", () => {
    const failed = { act: act("start", "failed") };
    const line = (more: Partial<Store>) => {
      const said = row({ ...failed, ...more });
      expect(said.warn).toBe(true);
      return [said.line, said.way];
    };
    const UPDATE = "アップデートに失敗しました";
    const START = "起動に失敗しました";
    expect(line({ running: true, behind: true })).toEqual([UPDATE, "renew"]);
    expect(line(all)).toEqual([UPDATE, "renew"]);
    expect(line({ behind: true })).toEqual([START, null]);
    expect(line({ running: true, held: true })).toEqual([START, null]);
    expect(line({})).toEqual([START, null]);
  });

  it("tells of none while the app is at work, but keeps the way out in its place", () => {
    for (const verb of ["start", "pause"] as const) {
      const working = { version: "2.6.0", act: act(verb, "doing") };
      expect(row({ ...all, ...working })).toEqual({
        line: "実行中、バージョン2.6.0",
        warn: false,
        way: "renew",
      });
    }
    expect(row({ old: true, act: act("hold", "doing") })).toEqual({
      line: "未起動",
      warn: false,
      way: "connections",
    });
  });
});

describe("what the app does to a service", () => {
  it("is what was pressed, over what the last look said", () => {
    const s = store("/a.db", { act: act("hold", "failed") });
    expect(pressed(s, "start").act).toEqual(act("start", "doing"));
    expect(pressed(s, undefined)).toBe(s);
  });

  it("is said in one line when it was not done", () => {
    expect(failure(act("pause", "failed"))).toBe("一時停止に失敗しました");
    expect(failure(act("hold", "failed"))).toBe("停止に失敗しました");
    expect(failure(act("start", "failed"))).toBe("起動に失敗しました");
    expect(failure(act("pause", "busy"))).toBe(
      "埋め込みの追加中のため一時停止できませんでした",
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

describe("a path of Windows put together with both slashes", () => {
  const home = "C:\\Users\\a";
  it("is shown with its own", () => {
    const own = "~\\.cpersona\\memory.db";
    expect(shortPath(`${home}/.cpersona/memory.db`, home)).toBe(own);
    expect(shortPath(`${home}\\.cpersona/memory.db`, `${home}/`)).toBe(own);
    expect(shortPath("C:/Users/a/.cpersona/memory.db", home)).toBe(own);
    expect(shortPath("d:/data\\x.db", home)).toBe("d:\\data\\x.db");
    expect(shortPath("\\\\nas\\s/x.db", home)).toBe("\\\\nas\\s\\x.db");
  });

  it("is not taken for one of another system, where a name can have the other", () => {
    expect(shortPath("/Users/a/x\\y.db", "/Users/a")).toBe("~/x\\y.db");
    expect(shortPath("/srv/c:/x\\y.db", "/Users/a")).toBe("/srv/c:/x\\y.db");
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

it("lists the store chosen in the setup first, whatever else runs", () => {
  const list = [
    store("/runs.db", { running: true, started_at: 200 }),
    store("/mine.db", { chosen: true }),
  ];
  expect(paths(ordered(list))).toEqual(["/mine.db", "/runs.db"]);
  expect(paths(ordered(list.reverse()))).toEqual(["/mine.db", "/runs.db"]);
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

describe("the screen after a look", () => {
  const first: Screen = { loading: true, data: null, picked: null };
  const found = (...stores: Store[]) => ({
    home: "/Users/a",
    stores,
    embedding: null,
    verbs: { hold: true, start: true },
  });
  const listed = (screen: Screen) => screen.data && paths(screen.data.stores);

  it("keeps the store on screen as the list's order changes around it", () => {
    const look = (a: Partial<Store>, b: Partial<Store>) =>
      found(store("/b.db", b), store("/a.db", a));
    const run = (at: number) => ({ running: true, started_at: at });
    // Nobody picked one: a.db comes first, as it was the last started.
    const both = looked(first, look(run(20), run(10)));
    expect(listed(both)).toEqual(["/a.db", "/b.db"]);
    expect(both).toMatchObject({ loading: false, picked: "/a.db" });
    // It is stopped, and the other comes first.
    const stopped = looked(both, look({ held: true }, run(10)));
    expect(listed(stopped)).toEqual(["/b.db", "/a.db"]);
    expect(stopped.picked).toBe("/a.db");
    const failed = looked(stopped, null);
    expect(failed).toEqual({ loading: false, data: null, picked: "/a.db" });
    // Neither runs, and the other was the last used.
    const early = { last_used: "2026-12-01" };
    const late = { last_used: "2026-12-20" };
    const paused = looked(failed, look(early, late));
    expect(listed(paused)).toEqual(["/b.db", "/a.db"]);
    expect(paused.picked).toBe("/a.db");
  });

  it("goes to the first store once its own is no longer listed", () => {
    const picked = { ...first, picked: "/gone.db" };
    expect(looked(picked, found(store("/a.db"))).picked).toBe("/a.db");
    expect(looked(picked, found()).picked).toBe("/gone.db");
  });

  it("is not loading once the first look has ended, whatever came of it", () => {
    expect(looked(first, null)).toEqual({ ...first, loading: false });
  });
});
