import { describe, expect, it, vi } from "vitest";
import { reload, reloaded } from "../lang";
import type {
  AppRow,
  Commands,
  ModelAnswer,
  ModelProgress,
  RuntimeAnswer,
  RuntimeProgress,
  StoreInUse,
} from "./commands";
import { controller } from "./controller";
import {
  due,
  finished,
  type Kept,
  kept,
  offered,
  type Plan,
  unfinished,
} from "./machine";

vi.mock("../lang", async (real) => ({
  ...(await real<typeof import("../lang")>()),
  reloaded: vi.fn(() => false),
}));

const PLAN: Plan = { apps: ["code"], agreed: true };
/** What is remembered of a run that was at work. */
const working = (plan: Plan): Kept => ({ plan, stop: null, left: false });
const versions = { cpersona: "2.7.0b1", python: "3.13.18" };
const runtime = (
  state: "ready" | "not_set_up" | "damaged",
  running: RuntimeProgress | null = null,
): RuntimeAnswer => ({ state: { state }, running, ...versions });
const otherVersion = (installed: string, newer: boolean): RuntimeAnswer => ({
  ...runtime("ready"),
  state: { state: "other_version", installed, newer },
});
const row = (id: AppRow["id"], more: Partial<AppRow> = {}) =>
  ({
    id,
    present: true,
    ours: false,
    other: false,
    unreadable: false,
    ...more,
  }) as AppRow;
const missing = (command: string) => () =>
  Promise.reject(`Command ${command} not found`);

/** A computer the setup runs on: what is there changes as the commands do their work,
 *  and `calls` notes the ones that change something. */
function computer(over: Partial<Commands> = {}) {
  const calls: string[] = [];
  /** The plugin each app was connected with. */
  const shown: string[] = [];
  const there = {
    runtime: runtime("not_set_up"),
    model: {
      state: "absent",
      dir: "/m",
      offer: { host: "h", total: 1 },
    } as ModelAnswer,
    apps: [row("code"), row("codex")],
  };
  let onRuntime: (p: RuntimeProgress) => void = () => {};
  let onModel: (p: ModelProgress) => void = () => {};
  const commands: Commands = {
    runtimeState: async () => there.runtime,
    runtimeInstall: async () => {
      calls.push("runtime");
      there.runtime = runtime("ready");
    },
    modelStatus: async () =>
      there.runtime.state.state === "ready"
        ? there.model
        : { state: "not_set_up" },
    modelInstall: async () => {
      calls.push("model");
      there.model = { state: "ready", dir: "/m" };
    },
    apps: async () => there.apps,
    connect: async (id, seen) => {
      calls.push(`connect ${id}`);
      shown.push(seen);
      const plugin = there.apps.find((a) => a.id === id)?.plugin;
      const now = row(id, {
        ours: true,
        plugin: plugin && (id === "codex" ? "unapproved" : "installed"),
      });
      there.apps = there.apps.map((a) => (a.id === id ? now : a));
      return now;
    },
    store: async () => ({
      home: "/h",
      path: "/h/s.db",
      exists: false,
      last_used: null,
      search: "vectors",
      embeds: true,
      existing: null,
      new: { path: "/h/s.db", made: false, apart: ["cursor"] },
    }),
    chooseStore: () => commands.store(),
    startService: async () => {
      calls.push("service");
      return "running";
    },
    stores: async () => ({ stores: [] }),
    onRuntime: (tell) => {
      onRuntime = tell;
    },
    onModel: (tell) => {
      onModel = tell;
    },
    ...over,
  };
  let kept: Kept | null = null;
  const keep = {
    read: () => kept,
    write: (k: Kept | null) => {
      kept = k;
    },
  };
  return {
    calls,
    shown,
    there,
    commands,
    keep,
    /** Starts the app's page: with a run for `plan` cut off at its start, else with
     *  what was remembered last. */
    start: (plan?: Plan) => {
      if (plan) kept = working(plan);
      return controller(commands, keep, async () => {});
    },
    remembered: () => kept,
    say: {
      runtime: (p: RuntimeProgress) => onRuntime(p),
      model: (p: ModelProgress) => onModel(p),
    },
  };
}

/** Lets everything that can happen happen. */
const settle = async () => {
  for (let i = 0; i < 60; i++) await Promise.resolve();
};
const ALL = ["runtime", "model", "connect code", "service"];
const said = (s: ReturnType<typeof controller>) =>
  Object.fromEntries(
    Object.entries(s.get().run?.rows ?? {}).map(([id, r]) => [id, r.at]),
  );

describe("the whole run", () => {
  it("installs, and asks before the model is fetched where it could not before", async () => {
    const pc = computer();
    const setup = pc.start();
    setup.shown();
    await settle();
    expect(setup.get()).toMatchObject({ open: true, step: 1, versions });
    setup.send({ type: "next", agreed: false });
    await settle();
    setup.send({ type: "next", agreed: false });
    await settle();
    setup.send({ type: "pick", app: "codex", on: false });
    expect(pc.calls).toEqual([]);
    setup.send({ type: "next", agreed: false });
    await settle();
    // CPersona is there now to say what the model is, and nothing goes on unasked.
    expect(pc.calls).toEqual(["runtime"]);
    expect(setup.get().run?.offer?.offer).toEqual({ host: "h", total: 1 });
    expect(pc.remembered()).toEqual(working({ ...PLAN, agreed: false }));
    setup.send({ type: "agree" });
    expect(pc.remembered()).toEqual(working(PLAN));
    await settle();
    expect(pc.calls).toEqual(ALL);
    const run = setup.get().run;
    expect(run && finished(run)).toBe(true);
    expect(pc.remembered()).toBe(null);
  });

  it("fetches no model for a user who declined it, before the run or in it", async () => {
    const pc = computer();
    const setup = pc.start({ apps: ["code"], agreed: false, declined: true });
    await settle();
    expect(pc.calls).toEqual(["runtime", "connect code", "service"]);
    expect(setup.get().run?.rows.model.at).toBe("absent");
    const later = computer();
    const asked = later.start({ apps: ["code"], agreed: false });
    await settle();
    expect(later.calls).toEqual(["runtime"]);
    asked.send({ type: "decline" });
    await settle();
    expect(later.calls).toEqual(["runtime", "connect code", "service"]);
    // One that is there already is used all the same.
    const there = computer();
    there.there.model = { state: "ready", dir: "/m" };
    const kept = there.start({ apps: [], agreed: false, declined: true });
    await settle();
    expect(kept.get().run?.rows.model.at).toBe("done");
  });

  it("goes on behind the settings where a language was chosen in the middle of it", async () => {
    const opens = (again: boolean) => {
      vi.mocked(reloaded).mockReturnValueOnce(again);
      const setup = computer().start(PLAN);
      return [setup.get().open, setup.get().run !== null];
    };
    expect(opens(false)).toEqual([true, true]);
    expect(opens(true)).toEqual([false, true]);
  });

  it("still tells what is left to do where a language is chosen after it", async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    vi.stubGlobal("window", { location: { reload() {} } });
    try {
      const pc = computer();
      pc.there.apps = [row("codex", { plugin: "absent" })];
      vi.mocked(reloaded).mockReturnValueOnce(true);
      const before = pc.start({ apps: ["codex"], agreed: true });
      await settle();
      expect(before.get()).toMatchObject({ open: false });
      reload();
      vi.mocked(reloaded).mockReturnValueOnce(true);
      const setup = pc.start();
      const { calls } = pc;
      calls.length = 0;
      setup.shown();
      await settle();
      const now = setup.get();
      expect(now.run).toEqual(before.get().run);
      expect(now.run?.still).toEqual([{ app: "codex", left: "unapproved" }]);
      expect([now.open, offered(now), unfinished(now)]).toEqual([
        ...[false, true, false],
      ]);
      setup.send({ type: "enter" });
      await settle();
      expect(setup.get()).toMatchObject({ open: true, step: 4, versions });
      setup.send({ type: "finish" });
      expect(offered(setup.get())).toBe(false);
      expect(calls).toEqual([]);
      // It was kept for that window alone.
      expect(pc.start().get().run).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("goes on from where it was after a restart, without a window", async () => {
    const pc = computer();
    pc.there.runtime = runtime("ready");
    pc.there.apps = [row("code", { ours: true }), row("codex")];
    const setup = pc.start({ apps: ["code", "codex"], agreed: true });
    await settle();
    // What is there is left alone.
    expect(pc.calls).toEqual(["model", "connect codex", "service"]);
    const run = setup.get().run;
    expect(run && finished(run)).toBe(true);
  });

  it("does a job once, however often the window opens in the middle of it", async () => {
    let end = () => {};
    const pc = computer({
      modelInstall: () => {
        pc.calls.push("model");
        return new Promise((r) => {
          end = () => {
            pc.there.model = { state: "ready" };
            r(null);
          };
        });
      },
    });
    const setup = pc.start(PLAN);
    await settle();
    pc.say.model({ received: 6e6, total: 9e6, stage: "download" });
    setup.send({ type: "leave" });
    setup.shown();
    setup.shown();
    await settle();
    expect(pc.calls).toEqual(["runtime", "model"]);
    expect(setup.get().open).toBe(true);
    expect(setup.get().run?.rows.model).toMatchObject({
      amount: { done: 6e6, total: 9e6 },
    });
    end();
    await settle();
    expect(pc.calls).toEqual(ALL);
  });
});

describe("a run that had stopped", () => {
  it("does nothing by itself when the app starts again, and goes on from there", async () => {
    const pc = computer();
    const { startService } = pc.commands;
    pc.commands.startService = () => Promise.reject("it said why");
    pc.start(PLAN);
    await settle();
    expect(pc.calls).toEqual(["runtime", "model", "connect code"]);
    // The user removes the connection, and the app is started again.
    pc.there.apps = [row("code"), row("codex")];
    pc.commands.startService = startService;
    pc.calls.length = 0;
    const setup = pc.start();
    setup.shown();
    await settle();
    expect(pc.calls).toEqual([]);
    expect(setup.get()).toMatchObject({
      open: true,
      versions,
      run: { rows: { service: { at: "failed" } } },
    });
    setup.send({ type: "retry" });
    await settle();
    expect(pc.calls).toEqual(["service"]);
    expect(pc.remembered()).toBe(null);
  });

  it("has another marketplace's plugin removed only where the row said so", async () => {
    const pc = computer();
    pc.there.apps = [row("code", { plugin: "other" })];
    pc.start({ apps: ["code"], agreed: true });
    await settle();
    pc.there.apps = [row("code", { plugin: "other" })];
    pc.start({ apps: ["code"], replaces: ["code"], agreed: true });
    await settle();
    expect(pc.shown).toEqual(["absent", "other"]);
  });

  it("makes no connection again that was removed since, also without a restart", async () => {
    const pc = computer();
    const { connect } = pc.commands;
    pc.commands.connect = (id, plugin) =>
      id === "codex"
        ? Promise.reject({ reason: "no_command" })
        : connect(id, plugin);
    const setup = pc.start({ apps: ["code", "codex"], agreed: true });
    await settle();
    expect(pc.remembered()).toMatchObject({
      plan: { apps: ["codex"] },
      stop: { row: "apps", problem: { reason: "no_command", app: "codex" } },
    });
    pc.there.apps = [row("code"), row("codex")];
    pc.commands.connect = connect;
    setup.send({ type: "retry" });
    await settle();
    expect(pc.calls).toEqual([
      "runtime",
      "model",
      "connect code",
      "connect codex",
      "service",
    ]);
  });
});

describe("a CPersona of another version", () => {
  const run = async (installed: RuntimeAnswer) => {
    const pc = computer();
    pc.there.runtime = installed;
    pc.commands.modelStatus = async () => ({ state: "ready" });
    const setup = pc.start(PLAN);
    await settle();
    return { calls: pc.calls, versions: setup.get().versions };
  };

  it("is replaced by a run when it is older", async () => {
    const { calls, versions: named } = await run(otherVersion("2.6.0", false));
    expect(calls).toEqual(["runtime", "connect code", "service"]);
    expect(named?.cpersona).toBe(versions.cpersona);
  });

  it("is kept and named when it is newer", async () => {
    const { calls, versions: named } = await run(otherVersion("2.8.0", true));
    expect(calls).toEqual(["connect code", "service"]);
    expect(named?.cpersona).toBe("2.8.0");
  });
});

describe("work this app's process does already", () => {
  it("is waited for, with how far it is, and not begun twice", async () => {
    const pc = computer();
    const far: RuntimeProgress = {
      stage: "packages",
      done: 3,
      total: 9,
      unit: "packages",
    };
    const looks = [
      runtime("not_set_up", far),
      runtime("not_set_up", { ...far, done: 8 }),
    ];
    const seen: unknown[] = [];
    pc.commands.runtimeState = async () => looks.shift() ?? runtime("ready");
    const models: ModelAnswer[] = [
      {
        state: "absent",
        running: { received: 5, total: 9, stage: "download" },
      },
      { state: "ready" },
    ];
    pc.commands.modelStatus = async () => models.shift() ?? { state: "ready" };
    const setup = pc.start(PLAN);
    setup.on(() => {
      const rows = setup.get().run?.rows;
      for (const r of [rows?.cpersona, rows?.model])
        if (r?.at === "run" && r.amount) seen.push(r.amount.done);
    });
    await settle();
    expect(new Set(seen)).toEqual(new Set([3, 8, 5]));
    expect(pc.calls).toEqual(["connect code", "service"]);
  });

  it("is waited for too when it began between the look and the call", async () => {
    const looks = [
      runtime("not_set_up"),
      runtime("not_set_up", {
        stage: "python",
        done: null,
        total: null,
        unit: null,
      }),
    ];
    const pc = computer({
      runtimeInstall: () =>
        Promise.reject({ stage: "python", reason: "busy", detail: "" }),
    });
    pc.commands.runtimeState = async () => looks.shift() ?? runtime("ready");
    pc.commands.modelStatus = async () => ({ state: "ready" });
    const setup = pc.start(PLAN);
    await settle();
    expect(said(setup)).toMatchObject({ python: "done", service: "done" });
  });

  it("is a failure when another copy of the app does it", async () => {
    const pc = computer({
      runtimeInstall: () =>
        Promise.reject({ stage: "python", reason: "busy", detail: "" }),
    });
    const setup = pc.start(PLAN);
    await settle();
    expect(setup.get().run?.rows.python).toMatchObject({
      at: "failed",
      problem: { reason: "busy" },
    });
  });
});

describe("a job that fails", () => {
  /** Fails the first time it is called, and then does as `then` does. */
  const once = <A extends unknown[], T>(
    error: unknown,
    then: (...args: A) => Promise<T>,
  ) => {
    let first = true;
    return (...args: A) => {
      if (!first) return then(...args);
      first = false;
      return Promise.reject(error);
    };
  };

  it.each([
    ["python", "python"],
    ["packages", "cpersona"],
    ["launcher", "cpersona"],
  ])("in the %s stage says so at %s, and the rest waits", async (stage, id) => {
    const pc = computer();
    pc.commands.runtimeInstall = once(
      { stage, reason: "network", detail: "why" },
      pc.commands.runtimeInstall,
    );
    const setup = pc.start(PLAN);
    await settle();
    expect(setup.get().run?.rows[id as "python"]).toEqual({
      at: "failed",
      problem: { reason: "network", detail: "why" },
    });
    expect(pc.calls).toEqual([]);
    expect(pc.remembered()?.stop).toMatchObject({ row: id });
    setup.send({ type: "retry" });
    await settle();
    expect(pc.calls).toEqual(ALL);
  });

  it("in the download begins it again and nothing before it", async () => {
    const pc = computer();
    pc.commands.modelInstall = once(
      { reason: "network", detail: "why" },
      pc.commands.modelInstall,
    );
    const setup = pc.start(PLAN);
    await settle();
    expect(said(setup)).toMatchObject({ model: "failed", check: "wait" });
    expect(pc.calls).toEqual(["runtime"]);
    setup.send({ type: "retry" });
    await settle();
    expect(pc.calls).toEqual(ALL);
  });

  it("in the check fetches the files again although their sizes look right", async () => {
    const pc = computer();
    let whole = false;
    pc.commands.modelInstall = async () => {
      pc.calls.push("model");
      whole = pc.calls.filter((c) => c === "model").length > 1;
    };
    pc.commands.modelStatus = async (verify) =>
      verify && !whole
        ? { state: "damaged" }
        : { state: pc.calls.includes("model") ? "ready" : "absent" };
    const setup = pc.start(PLAN);
    await settle();
    expect(setup.get().run?.rows.check).toMatchObject({
      at: "failed",
      problem: { reason: "hash_mismatch" },
    });
    expect(pc.calls).toEqual(["runtime", "model"]);
    setup.send({ type: "retry" });
    await settle();
    expect(pc.calls).toEqual([
      "runtime",
      "model",
      "model",
      "connect code",
      "service",
    ]);
  });

  it("in a check that could not be made makes the check again, and fetches nothing", async () => {
    const pc = computer();
    const { modelStatus } = pc.commands;
    pc.there.runtime = runtime("ready");
    pc.there.model = { state: "ready", dir: "/m" };
    let could = false;
    pc.commands.modelStatus = (verify) =>
      verify && !could
        ? Promise.reject({ reason: "other", detail: "it did not start" })
        : modelStatus(verify);
    // The model was there already, so no agreement to fetch it was asked for.
    const setup = pc.start({ ...PLAN, agreed: false });
    await settle();
    expect(setup.get().run?.rows.check).toMatchObject({ at: "failed" });
    could = true;
    setup.send({ type: "retry" });
    await settle();
    expect(setup.get().run?.offer).toBe(null);
    expect(pc.calls).toEqual(["connect code", "service"]);
  });

  it("in a check that finds a file missing goes back to the download", async () => {
    const pc = computer();
    let missing = true;
    pc.commands.modelStatus = async (verify) =>
      verify && missing ? { state: "incomplete" } : pc.there.model;
    const setup = pc.start(PLAN);
    await settle();
    expect(setup.get().run?.rows.check).toEqual({
      at: "failed",
      problem: { reason: "incomplete", detail: "incomplete" },
    });
    missing = false;
    setup.send({ type: "retry" });
    await settle();
    expect(pc.calls.filter((c) => c === "model").length).toBe(2);
  });

  it("at one AI app names it, and leaves those connected alone", async () => {
    const pc = computer();
    const connect = pc.commands.connect;
    let changed = false;
    pc.commands.connect = async (id, plugin) => {
      if (id === "codex" && !changed) {
        changed = true;
        // The command came back, but the settings do not hold the entry.
        return row(id);
      }
      return connect(id, plugin);
    };
    const setup = pc.start({ apps: ["code", "codex"], agreed: true });
    await settle();
    expect(setup.get().run?.rows.apps).toMatchObject({
      at: "failed",
      problem: { reason: "failed", app: "codex" },
    });
    expect(pc.calls).not.toContain("service");
    setup.send({ type: "retry" });
    await settle();
    expect(pc.calls).toEqual([
      "runtime",
      "model",
      "connect code",
      "connect codex",
      "service",
    ]);
  });

  it("of a plugin leaves the AI app connected, and says so", async () => {
    const pc = computer();
    pc.there.apps = [
      row("code", { plugin: "absent" }),
      row("codex", { plugin: "absent" }),
    ];
    const { connect } = pc.commands;
    pc.commands.connect = async (id, plugin) => {
      const now = await connect(id, plugin);
      if (id === "code") throw { reason: "plugin", detail: null };
      return now;
    };
    const setup = pc.start({ apps: ["code", "codex"], agreed: true });
    await settle();
    const { run } = setup.get();
    expect(run?.rows.apps).toEqual({ at: "done" });
    expect(run?.connected).toEqual(["code", "codex"]);
    expect(run?.still).toEqual([
      { app: "code", left: "plugin" },
      { app: "codex", left: "unapproved" },
    ]);
    expect(pc.calls).toContain("service");
  });

  it("before a plugin was installed has it installed the next time", async () => {
    const pc = computer();
    pc.there.apps = [
      row("code", { ours: true, plugin: "absent" }),
      row("codex", { ours: true, plugin: "installed" }),
    ];
    const setup = pc.start({ apps: ["code", "codex"], agreed: true });
    await settle();
    expect(pc.calls.filter((c) => c.startsWith("connect"))).toEqual([
      "connect code",
    ]);
    expect(setup.get().run?.still).toEqual([]);
  });

  it("at the service starts only it again", async () => {
    const pc = computer();
    pc.commands.startService = once("it said why", pc.commands.startService);
    const setup = pc.start(PLAN);
    await settle();
    expect(setup.get().run?.rows.service).toEqual({
      at: "failed",
      problem: { reason: "other", detail: "it said why" },
    });
    setup.send({ type: "retry" });
    await settle();
    expect(pc.calls).toEqual(ALL);
  });
});

describe("what this build or the installed CPersona cannot do", () => {
  it("is marked so, and the rest is done", async () => {
    const pc = computer({
      modelStatus: missing("embedding_status"),
      connect: missing("connect_app"),
      startService: async () => "starts_on_use",
    });
    const setup = pc.start(PLAN);
    await settle();
    expect(said(setup)).toEqual({
      python: "done",
      cpersona: "done",
      model: "absent",
      check: "absent",
      apps: "absent",
      service: "absent",
    });
    expect(pc.calls).toEqual(["runtime"]);
    expect(pc.remembered()).toBe(null);
  });

  it("tells a service no AI app would start from one that starts at its next use", async () => {
    for (const why of ["starts_on_use", "no_app"] as const) {
      const setup = computer({ startService: async () => why }).start(PLAN);
      await settle();
      expect(setup.get().run?.rows.service).toEqual({ at: "absent", why });
    }
  });

  it.each(["words", "others"] as const)(
    "fetches no model for a store searched by %s",
    async (search) => {
      const pc = computer();
      const { store } = pc.commands;
      pc.commands.store = async () => ({ ...(await store()), search });
      const setup = pc.start(PLAN);
      await settle();
      expect(said(setup)).toMatchObject({ model: "absent", check: "absent" });
      expect(pc.calls).toEqual(["runtime", "connect code", "service"]);
      // The run's row tells of this store, so the answer it had is the one kept.
      expect(setup.get().store).toMatchObject({ search });
    },
  );

  it("still knows the store of a run that had stopped after it", async () => {
    const pc = computer({
      connect: () => Promise.reject({ reason: "failed" }),
    });
    const { store } = pc.commands;
    pc.commands.store = async () => ({ ...(await store()), search: "others" });
    pc.start(PLAN);
    await settle();
    const setup = pc.start();
    setup.shown();
    await settle();
    expect(setup.get().run?.rows.model.at).toBe("absent");
    expect(setup.get().store).toMatchObject({ search: "others" });
  });

  it("covers a CPersona without the command for the model", async () => {
    const pc = computer({
      modelStatus: async () => ({ state: "unavailable" }),
    });
    const setup = pc.start(PLAN);
    await settle();
    expect(said(setup)).toMatchObject({ model: "absent", check: "absent" });
    expect(pc.calls).toEqual(["runtime", "connect code", "service"]);
  });

  it("is told at the model's step when the build has no such command", async () => {
    const pc = computer({ modelStatus: missing("embedding_status") });
    const setup = pc.start();
    setup.shown();
    await settle();
    setup.send({ type: "next", agreed: false });
    await settle();
    expect(setup.get().model).toBe("missing");
  });
});

describe("the store", () => {
  it("is asked for again each time its step shows", async () => {
    const pc = computer();
    const { store } = pc.commands;
    pc.commands.store = () => Promise.reject("no");
    const setup = pc.start();
    setup.shown();
    await settle();
    expect(setup.get().store).toBe("failed");
    pc.commands.store = store;
    setup.send({ type: "next", agreed: false });
    setup.send({ type: "back" });
    await settle();
    expect(setup.get().store).toMatchObject({ path: "/h/s.db" });
    pc.commands.store = async () => ({ ...(await store()), path: "/h/t.db" });
    setup.send({ type: "leave" });
    setup.send({ type: "enter" });
    await settle();
    expect(setup.get().store).toMatchObject({ path: "/h/t.db" });
  });
});

describe("the choice of the store", () => {
  /** A computer with a store there, whose app's process keeps a choice until told not to. */
  const choosing = () => {
    const there = { chosen: "/h/old.db", keeps: true };
    const answer = (): StoreInUse => ({
      home: "/h",
      path: there.chosen,
      exists: there.chosen === "/h/old.db",
      last_used: null,
      search: there.chosen === "/h/old.db" ? "others" : "vectors",
      embeds: true,
      existing: { path: "/h/old.db", last_used: null, apart: [] },
      new: { path: "/h/new.db", made: false, apart: ["cursor"] },
    });
    const pc = computer({
      store: async () => answer(),
      chooseStore: async (path) => {
        pc.calls.push(`choose ${path}`);
        if (!there.keeps) throw "no";
        there.chosen = path;
        return answer();
      },
    });
    const { apps } = pc.commands;
    pc.commands.apps = async () => {
      pc.calls.push(`rows for ${there.chosen}`);
      return apps();
    };
    return { pc, there };
  };
  const next = { type: "next", agreed: false } as const;

  it("is kept before the next step says anything, and the apps are asked for after it", async () => {
    const { pc } = choosing();
    const setup = pc.start();
    setup.shown();
    await settle();
    pc.calls.length = 0;
    setup.send({ type: "pick-store", store: "new" });
    // Picking alone keeps nothing: the user can still leave.
    await settle();
    expect(pc.calls).toEqual([]);
    setup.send(next);
    // A press before it is kept goes no further.
    setup.send(next);
    expect(setup.get()).toMatchObject({ step: 2, keeping: "/h/new.db" });
    await settle();
    expect(setup.get()).toMatchObject({
      step: 2,
      keeping: null,
      store: { path: "/h/new.db", search: "vectors" },
    });
    setup.send(next);
    await settle();
    expect(pc.calls).toEqual(["choose /h/new.db", "rows for /h/new.db"]);
  });

  it("is kept for the store that is there too, and can be changed until the run", async () => {
    const { pc, there } = choosing();
    const setup = pc.start();
    setup.shown();
    await settle();
    setup.send(next);
    await settle();
    setup.send({ type: "back" });
    setup.send({ type: "pick-store", store: "new" });
    setup.send(next);
    // Not waited for: the answers come in the order they were asked, and the last counts.
    setup.send({ type: "back" });
    setup.send({ type: "pick-store", store: "existing" });
    setup.send(next);
    await settle();
    // The one that is there was kept as well, though it was chosen at first.
    expect(pc.calls.find((c) => c.startsWith("choose"))).toBe(
      "choose /h/old.db",
    );
    expect(there.chosen).toBe("/h/old.db");
    expect(setup.get()).toMatchObject({
      step: 2,
      keeping: null,
      store: { path: "/h/old.db", search: "others" },
    });
  });

  /** The steps opened over a CPersona that works on the older store, and gone through. */
  const reopened = async () => {
    const { pc, there } = choosing();
    pc.there.runtime = runtime("ready");
    const setup = pc.start();
    setup.shown();
    await settle();
    setup.send({ type: "again" });
    await settle();
    setup.send({ type: "pick-store", store: "new" });
    setup.send(next);
    expect(setup.get().was).toBe("/h/old.db");
    return { pc, there, setup };
  };

  it("is taken back where the steps were only opened over one that works", async () => {
    for (const kept of [true, false]) {
      const { there, setup } = await reopened();
      // Also when the user is faster than the choice is kept.
      if (kept) await settle();
      // Nor does it matter how often the user goes back and on.
      setup.send({ type: "back" });
      setup.send(next);
      if (kept) await settle();
      setup.send({ type: "back" });
      setup.send({ type: "leave" });
      // The screens would else read the store that was turned from.
      expect(setup.get().open).toBe(true);
      await settle();
      expect(there.chosen).toBe("/h/old.db");
      expect(setup.get()).toMatchObject({
        open: false,
        was: null,
        leaving: false,
        store: { path: "/h/old.db" },
      });
      setup.send({ type: "again" });
      await settle();
      expect(setup.get().pickedStore).toBeNull();
    }
  });

  it("is left alone where it was only picked, and picked anew the next time", async () => {
    const { pc, there } = choosing();
    pc.there.runtime = runtime("ready");
    const setup = pc.start();
    setup.shown();
    await settle();
    setup.send({ type: "again" });
    await settle();
    setup.send({ type: "pick-store", store: "new" });
    setup.send({ type: "leave" });
    expect([setup.get().open, there.chosen]).toEqual([false, "/h/old.db"]);
    setup.send({ type: "again" });
    expect(setup.get().pickedStore).toBeNull();
  });

  it("is kept in a first setup that is left before its run", async () => {
    const { pc, there } = choosing();
    const setup = pc.start();
    setup.shown();
    await settle();
    setup.send({ type: "enter" });
    setup.send({ type: "pick-store", store: "new" });
    setup.send(next);
    await settle();
    setup.send({ type: "back" });
    setup.send({ type: "leave" });
    await settle();
    expect([setup.get().open, there.chosen]).toEqual([false, "/h/new.db"]);
  });

  it("is said not to be taken back, and the steps can be left then", async () => {
    const { pc, setup } = await reopened();
    await settle();
    setup.send({ type: "back" });
    await settle();
    pc.commands.chooseStore = () => Promise.reject("no");
    setup.send({ type: "leave" });
    await settle();
    expect(setup.get()).toMatchObject({ open: true, unkept: true, step: 1 });
    setup.send({ type: "leave" });
    expect(setup.get().open).toBe(false);
  });

  it("stays once a run has begun with it", async () => {
    const { pc, there, setup } = await reopened();
    await settle();
    pc.commands.startService = () => Promise.reject("no");
    setup.send(next);
    await settle();
    setup.send(next);
    await settle();
    setup.send({ type: "decline" });
    await settle();
    // The run would go on with another one than it began with.
    setup.send({ type: "leave" });
    await settle();
    expect([setup.get().open, there.chosen]).toEqual([false, "/h/new.db"]);
    setup.send({ type: "enter" });
    for (let i = 0; i < 3; i++) setup.send({ type: "back" });
    await settle();
    expect(setup.get().step).toBe(1);
    // Then the last choice stays, whichever it is.
    setup.send({ type: "pick-store", store: "existing" });
    setup.send(next);
    await settle();
    setup.send({ type: "back" });
    setup.send({ type: "leave" });
    await settle();
    expect([setup.get().open, there.chosen]).toEqual([false, "/h/old.db"]);
  });

  it("shows only the last one's answer", async () => {
    const { pc } = choosing();
    const { chooseStore } = pc.commands;
    const waiting: (() => void)[] = [];
    pc.commands.chooseStore = async (path) => {
      await new Promise<void>((r) => waiting.push(r));
      return chooseStore(path);
    };
    const setup = pc.start();
    setup.shown();
    await settle();
    setup.send({ type: "pick-store", store: "new" });
    setup.send(next);
    setup.send({ type: "back" });
    setup.send({ type: "pick-store", store: "existing" });
    setup.send(next);
    for (const last of [false, false, true]) {
      await settle();
      expect(setup.get().keeping).toBe("/h/old.db");
      expect(waiting).toHaveLength(1);
      waiting.pop()?.();
      if (last) await settle();
    }
    expect(setup.get()).toMatchObject({ keeping: null, step: 2 });
  });

  it("is waited for although a question asked before it fails", async () => {
    const { pc } = choosing();
    const { store } = pc.commands;
    const setup = pc.start();
    setup.shown();
    await settle();
    // The window is shown again, and the store asked for once more.
    let fail = () => {};
    pc.commands.store = () =>
      new Promise((_, reject) => {
        fail = () => reject("no");
      });
    setup.shown();
    await settle();
    pc.commands.store = store;
    setup.send({ type: "pick-store", store: "new" });
    let keep = () => {};
    const { chooseStore } = pc.commands;
    pc.commands.chooseStore = async (path) => {
      await new Promise<void>((r) => {
        keep = r;
      });
      return chooseStore(path);
    };
    setup.send(next);
    fail();
    await settle();
    expect(setup.get()).toMatchObject({ step: 2, keeping: "/h/new.db" });
    keep();
    await settle();
    expect(setup.get()).toMatchObject({
      keeping: null,
      store: { path: "/h/new.db" },
    });
  });

  it("goes back to the choice, and says so, when it could not be kept", async () => {
    const { pc, there } = choosing();
    there.keeps = false;
    const setup = pc.start();
    setup.shown();
    await settle();
    setup.send({ type: "pick-store", store: "new" });
    setup.send(next);
    await settle();
    expect(setup.get()).toMatchObject({
      step: 1,
      keeping: null,
      unkept: true,
      pickedStore: "new",
      store: { path: "/h/old.db" },
    });
    there.keeps = true;
    setup.send(next);
    expect(setup.get().unkept).toBe(false);
    await settle();
    expect(setup.get()).toMatchObject({
      step: 2,
      store: { path: "/h/new.db" },
    });
  });

  it("is kept of the store that is shown where there is nothing to choose between", async () => {
    const kept: string[] = [];
    const pc = computer();
    const { store } = pc.commands;
    // An AI app names one whose file is not there; a new one would get another path.
    const shown = async (): Promise<StoreInUse> => ({
      ...(await store()),
      path: "/h/named.db",
    });
    pc.commands.store = shown;
    pc.commands.chooseStore = async (path) => {
      kept.push(path);
      return shown();
    };
    const setup = pc.start();
    setup.shown();
    await settle();
    setup.send(next);
    await settle();
    expect(kept).toEqual(["/h/named.db"]);
    expect(setup.get()).toMatchObject({ step: 2, unkept: false });
  });
});

describe("whether the setup is needed", () => {
  const look = async (over: Partial<Commands>) => {
    const setup = computer(over).start();
    setup.shown();
    await settle();
    return setup.get();
  };

  it("leaves the app's screens when the look fails", async () => {
    const s = await look({ runtimeState: () => Promise.reject("no") });
    expect([s.open, s.needed]).toEqual([false, false]);
  });

  const store = {
    path: "/s.db",
    chosen: false,
    old: false,
    version: null,
    memory: null,
    behind: false,
    running: true,
    started_at: 1,
    last_used: null,
    held: false,
    holdable: false,
    startable: false,
    act: null,
  };

  it("does not take someone away from memory that works another way", async () => {
    for (const over of [
      { stores: async () => ({ stores: [store] }) },
      {
        stores: async () => ({
          stores: [{ ...store, running: false, held: true }],
        }),
      },
      // A remote server, or an install whose settings name no store.
      { apps: async () => [row("codex"), row("cursor", { other: true })] },
      { apps: async () => [row("code", { ours: true })] },
      // A claude.ai connector that Claude Code has seen.
      { apps: async () => [row("code", { remote: "seen" })] },
      // What cannot be known is not taken for nothing.
      { apps: async () => [row("code", { unreadable: true })] },
      { apps: () => Promise.reject("no") },
      { stores: () => Promise.reject("no") },
    ] satisfies Partial<Commands>[]) {
      const s = await look(over);
      expect([s.open, s.needed], String(over.apps)).toEqual([false, true]);
    }
  });

  it("comes back by itself where only the store of a setup that ended early is listed", async () => {
    const mine = { ...store, chosen: true, running: false };
    const s = await look({ stores: async () => ({ stores: [mine] }) });
    expect([s.open, s.needed]).toEqual([true, true]);
  });

  it("does not come back at every opening of the window once it was left", async () => {
    const pc = computer();
    let setup = pc.start();
    setup.shown();
    await settle();
    expect(setup.get().open).toBe(true);
    setup.send({ type: "leave" });
    for (const restart of [false, false, true, false]) {
      if (restart) setup = pc.start();
      setup.shown();
      await settle();
      expect(setup.get()).toMatchObject({ open: false, needed: true });
    }
    setup.send({ type: "enter" });
    expect(setup.get().open).toBe(true);
  });

  it("offers to replace an older CPersona, and does only that", async () => {
    const pc = computer();
    pc.there.runtime = otherVersion("2.6.0", false);
    const setup = pc.start();
    setup.shown();
    await settle();
    expect([setup.get().open, setup.get().outdated]).toEqual([false, true]);
    expect(pc.calls).toEqual([]);
    setup.send({ type: "enter" });
    await settle();
    expect(pc.calls).toEqual(["runtime", "service"]);
    const { run } = setup.get();
    expect(run && finished(run)).toBe(true);
    for (const [now, outdated] of [
      [runtime("ready"), false],
      [otherVersion("2.9.0", true), false],
      [runtime("not_set_up"), false],
    ] as const) {
      const s = await look({ runtimeState: async () => now });
      expect(s.outdated).toBe(outdated);
    }
  });

  it("updates an older CPersona by itself once after an update of the app", async () => {
    const pc = computer();
    pc.there.runtime = otherVersion("2.6.0", false);
    const setup = pc.start();
    setup.shown();
    setup.send({ type: "updated" });
    expect(pc.calls).toEqual([]);
    await settle();
    expect(pc.calls).toEqual(["runtime", "service"]);
    // Asked of a CPersona that is as new, nothing is done.
    const other = computer();
    other.there.runtime = runtime("ready");
    const done = other.start();
    done.send({ type: "updated" });
    done.shown();
    await settle();
    expect(other.calls).toEqual([]);
  });

  it("asks a CPersona that works no more", async () => {
    let asked = 0;
    const setup = computer({
      runtimeState: async () => {
        asked++;
        return otherVersion("2.6.0", false);
      },
    }).start();
    for (let i = 0; i < 3; i++) {
      setup.shown();
      await settle();
    }
    expect(asked).toBe(1);
    expect([setup.get().open, setup.get().needed]).toEqual([false, false]);
  });

  it("starts nothing by looking", async () => {
    const pc = computer();
    const setup = pc.start();
    setup.shown();
    await settle();
    expect(pc.calls).toEqual([]);
    expect([due(setup.get().run), kept(setup.get())]).toEqual([null, null]);
  });
});
