import { describe, expect, it } from "vitest";
import type { AppRow, ModelAnswer, RuntimeProgress } from "./commands";
import {
  advance,
  begun,
  canGoBack,
  currentRow,
  damaged,
  due,
  finished,
  holds,
  initial,
  JOBS,
  type Job,
  type Kept,
  kept,
  offered,
  type Plan,
  type Problem,
  picked,
  type RowId,
  type Run,
  type RunEvent,
  readKept,
  reduce,
  type Setup,
  type SetupEvent,
  stage,
  storeChoice,
  unfinished,
  updates,
} from "./machine";

const PLAN: Plan = { apps: ["code"], agreed: true };
const problem: Problem = { reason: "network", detail: "why" };
const play = (run: Run, ...events: RunEvent[]) => events.reduce(advance, run);
const does = (job: Job): RunEvent[] => [
  { type: "begin", job },
  { type: "done", job },
];
/** A run at `job`, with every job before it done. */
const at = (job: Job, plan = PLAN) =>
  play(begun(plan), ...JOBS.slice(0, JOBS.indexOf(job)).flatMap(does), {
    type: "begin",
    job,
  });
const says = (run: Run) =>
  Object.fromEntries(Object.entries(run.rows).map(([id, r]) => [id, r.at]));
const progress = (more: Partial<RuntimeProgress>): RunEvent => ({
  type: "runtime",
  progress: { stage: "python", done: null, total: null, unit: null, ...more },
});

describe("a run", () => {
  it("does its jobs in order and is then finished", () => {
    let run = begun(PLAN);
    const order: (Job | null)[] = [];
    while (due(run)) {
      const job = due(run) as Job;
      order.push(job);
      run = play(run, ...does(job));
    }
    expect(order).toEqual(["runtime", "model", "check", "apps", "service"]);
    expect(finished(run)).toBe(true);
    expect(currentRow(run)).toBe(null);
  });

  it("has nothing to connect when no app was chosen", () => {
    const run = play(at("check", { apps: [], agreed: true }), {
      type: "done",
      job: "check",
    });
    expect(due(run)).toBe("service");
  });

  it("moves from Python to CPersona as the setup of them says", () => {
    let run = at("runtime");
    expect(says(run)).toMatchObject({ python: "run", cpersona: "wait" });
    run = play(run, progress({ done: 3, total: 9, unit: "bytes" }));
    expect(run.rows.python).toEqual({
      at: "run",
      amount: { done: 3, total: 9, unit: "bytes" },
    });
    // The amount goes when there is none any more: none is kept or made up.
    run = play(run, progress({}));
    expect(run.rows.python).toEqual({ at: "run", amount: null });
    run = play(
      run,
      progress({ stage: "packages", done: 0, total: 39, unit: "packages" }),
    );
    expect(says(run)).toMatchObject({ python: "done", cpersona: "run" });
    run = play(run, progress({ stage: "launcher" }));
    expect(run.rows.cpersona).toEqual({ at: "run", amount: null });
  });

  it("counts a download by what came in and the check after it by nothing", () => {
    const model = (stage: "download" | "verify", total: number | null) =>
      play(at("model"), {
        type: "model",
        progress: { received: 5, total, stage },
      }).rows.model;
    expect(model("download", 10)).toEqual({
      at: "run",
      amount: { done: 5, total: 10, unit: "bytes" },
    });
    expect(model("download", null)).toMatchObject({ amount: { total: null } });
    expect(model("verify", 10)).toEqual({ at: "run", amount: null });
  });

  it("takes no word of a job it is not at", () => {
    const run = at("check");
    for (const event of [
      progress({ done: 1, total: 2, unit: "bytes" }),
      {
        type: "model",
        progress: { received: 5, total: 10, stage: "download" },
      },
      { type: "done", job: "model" },
      { type: "done", job: "service" },
      { type: "absent", job: "apps" },
      { type: "failed", job: "runtime", row: "python", problem },
      { type: "begin", job: "service" },
      { type: "connecting", app: "code" },
      { type: "offer", offer: { state: "absent" } },
      { type: "agree" },
      { type: "retry" },
    ] satisfies RunEvent[])
      expect(advance(run, event), JSON.stringify(event)).toBe(run);
  });

  // Every row a job can fail at, and the job that is done next once tried again.
  const failures: [Job, RowId, Job][] = [
    ["runtime", "python", "runtime"],
    ["runtime", "cpersona", "runtime"],
    ["model", "model", "model"],
    ["check", "check", "check"],
    ["apps", "apps", "apps"],
    ["service", "service", "service"],
  ];
  it.each(failures)(
    "stops when %s fails at %s, and tries again from %s",
    (job, row, again) => {
      const stopped = play(at(job), { type: "failed", job, row, problem });
      expect(stopped.rows[row]).toEqual({ at: "failed", problem });
      expect(due(stopped)).toBe(null);
      expect(finished(stopped)).toBe(false);
      // The rows before it are done, those after it still wait.
      const rows = Object.values(says(stopped));
      const i = rows.indexOf("failed");
      expect(rows.slice(0, i).every((r) => r === "done")).toBe(true);
      expect(rows.slice(i + 1).every((r) => r === "wait")).toBe(true);

      let run = play(stopped, { type: "retry" });
      expect(Object.values(says(run))).not.toContain("failed");
      expect(due(run)).toBe(again);
      while (due(run)) run = play(run, ...does(due(run) as Job));
      expect(finished(run)).toBe(true);
    },
  );

  it("fetches the model again only after its files were found to be bad", () => {
    const again = (job: "model" | "check", reason: string) => {
      const run = play(
        at(job),
        { type: "failed", job, row: job, problem: { reason, detail: "" } },
        { type: "retry" },
      );
      return [due(run), run.refetch];
    };
    expect(again("check", "hash_mismatch")).toEqual(["model", true]);
    expect(again("check", "incomplete")).toEqual(["model", true]);
    // A check that could not be made says nothing of the files.
    expect(again("check", "other")).toEqual(["check", false]);
    // Nor does a file that came in wrong: it was not put in place.
    expect(again("model", "hash_mismatch")).toEqual(["model", false]);
  });

  it("goes on without what cannot be done, and has no files to check without a model", () => {
    let run = play(at("model"), { type: "absent", job: "model" });
    expect(says(run)).toMatchObject({ model: "absent", check: "absent" });
    expect(due(run)).toBe("apps");
    run = play(
      run,
      { type: "begin", job: "apps" },
      { type: "absent", job: "apps" },
    );
    expect(due(run)).toBe("service");
    run = play(
      run,
      { type: "begin", job: "service" },
      { type: "absent", job: "service" },
    );
    expect(finished(run)).toBe(true);
  });

  it("waits for the user to agree before the model is fetched", () => {
    const offer = { state: "absent" };
    const waiting = play(at("model", { ...PLAN, agreed: false }), {
      type: "offer",
      offer,
    });
    expect(waiting.offer).toBe(offer);
    expect(due(waiting)).toBe(null);
    expect(waiting.plan.agreed).toBe(false);
    const agreed = play(waiting, { type: "agree" });
    expect(agreed.plan.agreed).toBe(true);
    expect(due(agreed)).toBe("model");
  });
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
const act = (state: Setup, ...events: SetupEvent[]) =>
  events.reduce(reduce, state);
const next: SetupEvent = { type: "next", agreed: false };
const looked = (
  more: Partial<Extract<SetupEvent, { type: "looked" }>>,
): SetupEvent => ({
  type: "looked",
  missing: false,
  damaged: false,
  outdated: false,
  elsewhere: false,
  ...more,
});

describe("when the setup shows", () => {
  it("opens by itself only for someone with no CPersona at all", () => {
    const open = (event: SetupEvent) => {
      const s = act(initial(null), event);
      return [s.open, offered(s)];
    };
    expect(initial(null).open).toBe(false);
    expect(open(looked({ missing: true }))).toEqual([true, false]);
    expect(open(looked({ missing: true, elsewhere: true }))).toEqual([
      false,
      true,
    ]);
    expect(open(looked({ damaged: true }))).toEqual([false, true]);
    expect(open(looked({}))).toEqual([false, false]);
  });

  it("is not brought back by itself once it was left with nothing at work", () => {
    const s = act(initial(null), looked({ missing: true }), { type: "leave" });
    const again = act(s, { type: "shown" }, looked({ missing: true }));
    expect([again.open, offered(again)]).toEqual([false, true]);
    // Nor by a restart of the app, until the user opens it again.
    const restarted = act(initial(kept(s)), looked({ missing: true }));
    expect([restarted.open, offered(restarted)]).toEqual([false, true]);
    const entered = act(restarted, { type: "enter" });
    expect([entered.open, kept(entered)]).toEqual([true, null]);
  });

  it("can be left at any time, and entered again where it was", () => {
    let s = act(initial(null), looked({ missing: true }), next, {
      type: "leave",
    });
    expect([s.open, offered(s), s.step]).toEqual([false, true, 2]);
    s = act(s, { type: "enter" });
    expect([s.open, s.step]).toEqual([true, 2]);
  });

  it("only replaces an older CPersona, which works until then", () => {
    const old = act(initial(null), looked({ outdated: true }));
    expect([old.open, offered(old), updates(old)]).toEqual([false, true, true]);
    expect(unfinished(old)).toBe(false);
    const s = act(old, { type: "enter" });
    expect([s.open, s.step, s.run?.plan]).toEqual([
      true,
      4,
      { apps: [], agreed: false, update: true },
    ]);
    // What works is not said to be not set up, now, after a failure or after a restart.
    const failed = act(s, {
      type: "failed",
      job: "runtime",
      row: "cpersona",
      problem,
    });
    const text = JSON.stringify(kept(failed));
    const later = initial(readKept(text));
    for (const each of [s, failed, later]) {
      expect(unfinished(each)).toBe(false);
      expect(updates(each)).toBe(true);
      // There are no choices to go back to.
      expect(canGoBack(each)).toBe(false);
    }
    expect([later.works, later.outdated]).toEqual([true, true]);
    // One at work is shown, and so is a setup that failed, which has the way back.
    expect(act(s, { type: "again" }).run).toBe(s.run);
    const other = {
      ...failed,
      run: { ...begun(PLAN), rows: failed.run?.rows },
    };
    expect(act(other as Setup, { type: "again" }).run).toBe(other.run);
    // The store can still be chosen, by the setup's own steps.
    const steps = act(later, { type: "again" });
    expect([steps.step, steps.run, updates(steps)]).toEqual([1, null, false]);
    expect(updates(act(steps, { type: "leave" }))).toBe(true);
    const away = act(failed, { type: "leave" });
    expect([away.open, offered(away)]).toEqual([false, true]);
    expect(act(away, { type: "enter" }).run).toBe(failed.run);
    // It asks for no model, which the settings offer.
    expect(due(act(s, ...does("runtime")).run)).toBe("service");
    const over = act(s, ...JOBS.flatMap(does));
    expect([over.outdated, updates(over)]).toEqual([false, true]);
    const closed = act(over, { type: "finish" });
    expect([offered(closed), updates(closed)]).toEqual([false, false]);
    const behind = act(s, { type: "leave" }, ...JOBS.flatMap(does));
    expect([behind.run, offered(behind)]).toEqual([null, false]);
    // One that does not start is set up again, not updated.
    const broken = act(initial(null), looked({ damaged: true }));
    expect(updates(broken)).toBe(false);
    expect(act(broken, { type: "enter" }).step).toBe(1);
  });

  it("goes on with an update of the app where that comes with a newer CPersona", () => {
    const updated: SetupEvent = { type: "updated" };
    const old = looked({ outdated: true });
    const plan = { apps: [], agreed: false, update: true };
    // Whichever is known first.
    for (const events of [
      [updated, old],
      [old, updated],
    ]) {
      const s = act(initial(null), ...events);
      expect([s.open, s.step, s.run?.plan]).toEqual([true, 4, plan]);
      // It fetches no model.
      expect(due(act(s, ...does("runtime")).run)).toBe("service");
    }
    // Without an update of the app it waits for the user.
    expect(act(initial(null), old).run).toBeNull();
    // It does nothing for a CPersona that is missing, damaged or new enough, then or later.
    for (const event of [
      looked({ missing: true }),
      looked({ missing: true, elsewhere: true }),
      looked({ damaged: true }),
      looked({}),
    ])
      for (const s of [
        act(initial(null), updated, event),
        act(initial(null), event, updated),
      ]) {
        expect(s.run).toBeNull();
        expect(s.open).toBe(act(initial(null), event).open);
        expect(act(s, old).run).toBeNull();
      }
  });

  it("leaves a setup that is remembered to the user after an update of the app", () => {
    const old = act(initial(null), looked({ outdated: true }));
    const failed = act(
      old,
      { type: "enter" },
      {
        type: "failed",
        job: "runtime",
        row: "cpersona",
        problem,
      },
    );
    const away = act(failed, { type: "leave" });
    for (const state of [failed, away]) {
      const later = initial(readKept(JSON.stringify(kept(state))));
      const s = act(later, { type: "updated" });
      expect(s).toBe(later);
      // Nor is it begun as soon as the user leaves the steps for another store.
      const steps = act(s, { type: "again" }, looked({ outdated: true }));
      expect(act(steps, { type: "leave" }).run).toBeNull();
    }
  });

  it("can be gone through again to choose another store, and harms nothing", () => {
    const done = act(initial(null), looked({}));
    const s = act(done, { type: "again" });
    expect([s.open, s.step, updates(s)]).toEqual([true, 1, false]);
    expect(offered(act(s, { type: "leave" }))).toBe(false);
    const run = act(s, next, next, next);
    expect([run.step, unfinished(run)]).toEqual([4, false]);
    const left = act(run, { type: "leave" });
    expect(offered(left)).toBe(true);
    expect(unfinished(initial(readKept(JSON.stringify(kept(left)))))).toBe(
      false,
    );
    // The screens behind it are told when it is over.
    expect([stage(done), stage(s), stage(left)]).toEqual([
      "done",
      "done",
      "runs",
    ]);
    expect(stage(act(left, ...JOBS.flatMap(does)))).toBe("done");
    // Also where something is left for the user to do, and the run is still shown.
    const told = act(s, next, next);
    const some = act({ ...told, run: begun(PLAN) }, { type: "leave" });
    const over = act(
      some,
      ...does("runtime"),
      ...does("model"),
      ...does("check"),
      { type: "begin", job: "apps" },
      { type: "connected", app: "code", left: "plugin" },
      { type: "done", job: "apps" },
      ...does("service"),
    );
    expect([over.run !== null, stage(over)]).toEqual([true, "done"]);
    // Where there is an older CPersona to replace too, the steps are the setup's.
    const old = act(initial(null), looked({ outdated: true }));
    const steps = act(old, { type: "again" });
    expect([steps.step, steps.run, updates(steps)]).toEqual([1, null, false]);
    expect(updates(act(steps, { type: "leave" }))).toBe(true);
    // A run that goes on is shown, not begun anew; and one that is needed is needed still.
    const on = act(left, { type: "again" });
    expect([on.run, on.step]).toEqual([left.run, 4]);
    // The steps begin with the store, also where they were left at a later one.
    const later = act(s, next, { type: "leave" }, { type: "again" });
    expect([later.step, later.before]).toEqual([1, 1]);
    const missing = act(initial(null), looked({ missing: true }));
    const first = act(missing, { type: "again" }, next, next, next);
    expect(unfinished(first)).toBe(true);
  });

  it("still knows of an older CPersona after a restart, whatever was run", () => {
    const old = act(initial(null), looked({ outdated: true }));
    const cut = act(old, { type: "again" }, next, next, next, {
      type: "failed",
      job: "runtime",
      row: "cpersona",
      problem,
    });
    expect(cut.run?.plan.update).toBeUndefined();
    const later = initial(readKept(JSON.stringify(kept(cut))));
    expect([later.outdated, updates(later)]).toEqual([true, false]);
  });

  it("goes on without the model where the user declines it", () => {
    const start = act(initial(null), looked({ missing: true }), next);
    const skip = { type: "next", agreed: false, declined: true } as const;
    const plan = (...events: SetupEvent[]) =>
      act(start, ...events, next).run?.plan;
    expect(plan(skip)).toEqual({ apps: [], agreed: false, declined: true });
    // The last answer counts.
    const agree = { type: "next", agreed: true } as const;
    expect(plan(skip, { type: "back" }, agree)?.declined).toBeUndefined();
    expect(plan(agree, { type: "back" }, skip)).toEqual({
      apps: [],
      agreed: false,
      declined: true,
    });
    const offer = { state: "absent" } as ModelAnswer;
    const asked = act(start, next, next, ...does("runtime"), {
      type: "offer",
      offer,
    });
    expect(due(asked.run)).toBeNull();
    const without = act(asked, { type: "decline" });
    expect(due(without.run)).toBe("service");
    expect(without.run?.rows.model.at).toBe("absent");
    expect(without.run?.rows.check.at).toBe("absent");
    // It is still so for one who goes back after a failure, also after a restart.
    const cut = initial({
      plan: { apps: [], agreed: false, declined: true },
      stop: { row: "service", problem, absent: ["model", "check"] },
      left: false,
    });
    const back = act(cut, { type: "back" }, next);
    expect(back.run?.plan.declined).toBe(true);
    // Also after a restart in the middle.
    expect(readKept(JSON.stringify(kept(without)))?.plan?.declined).toBe(true);
    // Nothing was asked: there is nothing to decline.
    expect(act(start, next, next, { type: "decline" }).run?.plan).toEqual({
      apps: [],
      agreed: false,
    });
  });

  it("holds back a new start of the app while the user chooses or it is at work", () => {
    const works = act(initial(null), looked({}));
    expect(holds(works)).toBe(false);
    // The store that was chosen before is only known here, until it is chosen again.
    const store = {
      existing: { path: "/old.db" },
      new: { path: "/new.db" },
      path: "/old.db",
    } as Setup["store"];
    const steps = act(
      works,
      { type: "again" },
      { type: "store", found: store },
    );
    const chosen = act(steps, { type: "pick-store", store: "new" }, next);
    expect([chosen.was, chosen.step]).toEqual(["/old.db", 2]);
    const kept = { ...(store as object), path: "/new.db" } as Setup["store"];
    const later = act(chosen, { type: "store", found: kept });
    const leaves = act(later, { type: "leave" });
    expect(leaves.leaving).toBe(true);
    for (const s of [steps, chosen, later, act(later, next), leaves])
      expect(holds(s)).toBe(true);
    expect(holds(act(leaves, { type: "store", found: store }))).toBe(false);
    // A run does, on its screen or behind the app's, until it is over or stops.
    const run = act(later, next, next);
    for (const s of [run, act(run, { type: "leave" })]) {
      expect(holds(s)).toBe(true);
      expect(holds(act(s, ...does("runtime")))).toBe(true);
      const failed = { type: "failed", job: "runtime", row: "python" } as const;
      expect(holds(act(s, { ...failed, problem }))).toBe(false);
      expect(holds(act(s, ...JOBS.flatMap(does)))).toBe(false);
    }
    // To change the choices after that is to choose again.
    const failed = { type: "failed", job: "runtime", row: "python" } as const;
    const back = act(run, { ...failed, problem }, { type: "back" });
    expect([back.step, holds(back)]).toEqual([3, true]);
  });

  it("is not entered when it is not needed", () => {
    expect(act(initial(null), { type: "enter" }).open).toBe(false);
  });

  it("shows again when the window opens while a run is not finished", () => {
    const begun = act(
      initial(null),
      looked({ missing: true }),
      next,
      next,
      next,
    );
    const failed: SetupEvent = {
      type: "failed",
      job: "runtime",
      row: "python",
      problem,
    };
    const shown = (...events: SetupEvent[]) => {
      const s = act(begun, ...events);
      expect(s.open).toBe(false);
      return [act(s, { type: "shown" }).open, initial(kept(s)).open];
    };
    // Also after a restart of the app: at work, and stopped behind the app's screens.
    expect(shown({ type: "leave" })).toEqual([true, true]);
    expect(shown({ type: "leave" }, failed)).toEqual([true, true]);
    // The user saw it stop, and left it so.
    expect(shown(failed, { type: "leave" })).toEqual([false, false]);
    // Nothing was begun: a window that opens does not bring it back by itself.
    const before = act(
      initial(null),
      looked({ missing: true, elsewhere: true }),
    );
    expect(act(before, { type: "shown" }).open).toBe(false);
  });
});

describe("the steps", () => {
  it("lead to a run with what was chosen", () => {
    const s = act(
      initial(null),
      {
        type: "apps",
        found: [
          row("code"),
          row("codex", { other: true }),
          row("desktop", { blocked: "not_set_up" }),
          row("cursor"),
          row("agy", { unreadable: true }),
          row("grok", { present: false }),
        ],
      },
      { type: "pick", app: "cursor", on: true },
      { type: "pick", app: "agy", on: true },
      { type: "pick", app: "code", on: false },
      next,
      { type: "next", agreed: true },
      next,
    );
    expect(s.step).toBe(4);
    expect(s.run?.plan).toEqual({ apps: ["desktop", "cursor"], agreed: true });
  });

  it("remember which rows said that another plugin is removed", () => {
    const s = act(
      initial(null),
      {
        type: "apps",
        found: [
          row("code", { plugin: "other" }),
          row("codex", { plugin: "absent" }),
          row("cursor", { plugin: "other" }),
        ],
      },
      next,
      { type: "next", agreed: true },
      next,
    );
    const plan = {
      apps: ["code", "codex"],
      replaces: ["code"],
      agreed: true,
    };
    expect(s.run?.plan).toEqual(plan);
    const text = JSON.stringify(kept(s));
    expect(readKept(text)?.plan).toEqual(plan);
  });

  it("show the AI apps' rows only for the store that is chosen", () => {
    const store = {
      home: "/h",
      path: "/h/old.db",
      exists: true,
      last_used: null,
      search: "words" as const,
      embeds: false,
      existing: { path: "/h/old.db", last_used: null, apart: [] },
      new: { path: "/h/new.db", made: false, apart: [] },
    };
    const s = act(
      initial(null),
      { type: "store", found: store },
      { type: "apps", found: [row("code", { blocked: "store_settings" })] },
      { type: "pick-store", store: "new" },
      next,
    );
    expect([s.step, s.keeping, s.apps]).toEqual([2, "/h/new.db", "asking"]);
    const kept = { ...store, path: "/h/new.db", exists: false };
    const there = act(s, { type: "store", found: kept });
    const over = act(there, next, next, ...JOBS.flatMap(does), {
      type: "finish",
    });
    // The next setup asks again, by the store that is used then.
    expect([over.open, over.pickedStore]).toEqual([false, null]);

    // Once it is kept, the store in use tells the choice, whatever is found later.
    expect([there.pickedStore, storeChoice(there)]).toEqual([null, "new"]);
    const alone = {
      ...kept,
      existing: { ...store.existing, path: "/h/new.db" },
      new: { path: "/h/other.db", made: false, apart: [] },
    };
    const later = act(there, { type: "store", found: alone });
    expect(storeChoice(later)).toBe("existing");
    // A pick made while another one was being kept stays.
    const turned = act(
      s,
      { type: "back" },
      { type: "pick-store", store: "existing" },
      { type: "store", found: kept },
    );
    expect(storeChoice(turned)).toBe("existing");
  });

  it("connect no app whose settings are not known", () => {
    expect(picked(initial(null))).toEqual([]);
    expect(picked({ ...initial(null), apps: "failed" })).toEqual([]);
  });

  it("offer no app that the build says cannot be connected", () => {
    const s = act(initial(null), {
      type: "apps",
      found: [
        row("code", { blocked: "store_settings" }),
        row("codex", { ours: true }),
      ],
    });
    expect(picked(s)).toEqual([]);
  });

  it("lead to a run without an app when the store has another app's settings", () => {
    // Told before CPersona is set up, though that is in the way too.
    const s = act(
      initial(null),
      {
        type: "apps",
        found: [
          row("code", { other: true }),
          row("codex", { blocked: "store_settings" }),
          row("desktop", { blocked: "store_settings" }),
        ],
      },
      next,
      next,
      next,
    );
    expect(s.run?.plan.apps).toEqual([]);
    expect(s.run?.rows.apps).toEqual({ at: "done" });
  });

  it("take the agreement back when the step is gone through again without it", () => {
    const s = act(
      initial(null),
      next,
      { type: "next", agreed: true },
      { type: "back" },
    );
    expect(s.step).toBe(2);
    expect(act(s, next, next).run?.plan.agreed).toBe(false);
  });

  it("can be gone back to from a run only once it failed, and then changed", () => {
    let s = act(initial(null), next, next, next);
    expect(act(s, { type: "back" })).toBe(s);
    s = act(
      s,
      { type: "begin", job: "runtime" },
      { type: "failed", job: "runtime", row: "python", problem },
      { type: "back" },
    );
    expect(s.step).toBe(3);
    // It is still not finished, should the app close here.
    expect(kept(s)).not.toBe(null);
    s = act(s, next);
    expect(s.step).toBe(4);
    expect(due(s.run)).toBe("runtime");
  });
});

describe("a run across restarts", () => {
  const all: SetupEvent[] = JOBS.flatMap(does);
  /** A run that was at work when the app ended. */
  const CUT_OFF: Kept = { plan: PLAN, stop: null, left: false };
  const restart = (s: Setup) => initial(readKept(JSON.stringify(kept(s))));

  it("is remembered until it is finished", () => {
    let s = act(initial(null), next, next, next);
    for (const event of all) {
      expect(kept(s), JSON.stringify(event)).toEqual({
        plan: { apps: [], agreed: false },
        stop: null,
        left: false,
      });
      s = act(s, event);
    }
    expect(kept(s)).toBe(null);
  });

  it("begins again from the first job, with the same choices, when it was at work", () => {
    const s = initial(CUT_OFF);
    expect([s.open, s.step, due(s.run)]).toEqual([true, 4, "runtime"]);
    expect(s.run?.plan).toEqual(PLAN);
  });

  it("still waits for the user when it had stopped, and shows where", () => {
    const events: SetupEvent[] = [
      ...does("runtime"),
      { type: "begin", job: "model" },
      { type: "absent", job: "model" },
      ...does("apps"),
      { type: "begin", job: "service" },
      { type: "failed", job: "service", row: "service", problem },
    ];
    const s = restart(act(initial(CUT_OFF), ...events));
    expect(due(s.run)).toBe(null);
    expect(s.run && says(s.run)).toEqual({
      python: "done",
      cpersona: "done",
      model: "absent",
      check: "absent",
      apps: "done",
      service: "failed",
    });
    expect(s.run?.rows.service).toEqual({ at: "failed", problem });
    const again = act(s, { type: "retry" });
    expect(due(again.run)).toBe("service");
    // Tried again, it is at work: a second restart goes on with it.
    expect(due(restart(again).run)).toBe("runtime");
  });

  it("does not make a connection again that it had made", () => {
    const both = { ...CUT_OFF, plan: { ...PLAN, apps: ["code", "codex"] } };
    const s = act(
      initial(both as Kept),
      ...does("runtime"),
      ...does("model"),
      ...does("check"),
      { type: "begin", job: "apps" },
      { type: "connecting", app: "code" },
      { type: "connected", app: "code" },
      { type: "connecting", app: "codex" },
    );
    expect(s.run?.connected).toEqual(["code"]);
    expect(restart(s).run?.plan.apps).toEqual(["codex"]);
    const failed = act(s, {
      type: "failed",
      job: "apps",
      row: "apps",
      problem: { ...problem, app: "codex" },
    });
    expect(restart(failed).run?.plan.apps).toEqual(["codex"]);
    expect(restart(failed).run?.rows.apps).toMatchObject({
      problem: { app: "codex" },
    });
  });

  it("stays on the screen when it ends there, until the user has seen it", () => {
    let s = act(initial(CUT_OFF), ...all);
    expect(s.open).toBe(true);
    expect(s.run && finished(s.run)).toBe(true);
    s = act(s, { type: "finish" });
    expect([s.open, s.run, s.step, offered(s)]).toEqual([
      false,
      null,
      1,
      false,
    ]);
  });

  it("is over when it ends behind the app's screens", () => {
    const s = act(initial(CUT_OFF), { type: "leave" }, ...all);
    expect([s.open, s.run, offered(s)]).toEqual([false, null, false]);
  });

  it("still offers its end when something was left to do in an app", () => {
    const left: SetupEvent[] = [
      ...does("runtime"),
      ...does("model"),
      ...does("check"),
      { type: "begin", job: "apps" },
      { type: "connected", app: "codex", left: "unapproved" },
      { type: "done", job: "apps" },
      ...does("service"),
    ];
    let s = act(initial(CUT_OFF), { type: "leave" }, ...left);
    expect([s.open, offered(s), unfinished(s)]).toEqual([false, true, false]);
    s = act(s, { type: "enter" });
    expect([s.open, s.step]).toEqual([true, 4]);
    expect(s.run?.still).toEqual([{ app: "codex", left: "unapproved" }]);
    s = act(s, { type: "finish" });
    expect([s.open, s.run, offered(s)]).toEqual([false, null, false]);
  });

  it("remembers what it connected, and what was left to do there", () => {
    const s = act(
      initial(CUT_OFF),
      ...does("runtime"),
      ...does("model"),
      ...does("check"),
      { type: "begin", job: "apps" },
      { type: "connected", app: "code", left: "plugin" },
    );
    const again = restart(s).run;
    expect(again?.connected).toEqual(["code"]);
    expect(again?.still).toEqual([{ app: "code", left: "plugin" }]);
    // Nothing else is taken for what was left.
    const text = JSON.stringify({
      ...CUT_OFF,
      connected: ["x", "code"],
      still: [null, { app: "x", left: "plugin" }, { app: "code", left: "x" }],
    });
    expect(readKept(text)).toMatchObject({ connected: ["code"], still: [] });
  });

  it("cannot be finished before it is", () => {
    const s = initial(CUT_OFF);
    expect(act(s, { type: "finish" })).toBe(s);
  });

  it("is read back only from what was written", () => {
    const stop = { row: "apps", problem, absent: ["model", "check"] } as const;
    for (const said of [
      CUT_OFF,
      { ...CUT_OFF, stop },
      { plan: null, stop: null, left: true },
    ])
      expect(readKept(JSON.stringify(said))).toEqual(said);
    expect(
      readKept('{"plan":{"apps":["codex","code","x"],"agreed":1},"left":1}'),
    ).toEqual({
      plan: { apps: ["code", "codex"], agreed: false },
      stop: null,
      left: false,
    });
    for (const text of [
      null,
      "",
      "{",
      "3",
      "{}",
      '{"plan":{"apps":"code"}}',
      // It had stopped, at a place this version does not know: it does not go on.
      JSON.stringify({ ...CUT_OFF, stop: { ...stop, row: "unknown" } }),
      JSON.stringify({ ...CUT_OFF, stop: { row: "apps", problem } }),
    ])
      expect(readKept(text), String(text)).toBe(null);
  });
});

describe("a CPersona that does not start", () => {
  const looked = {
    type: "looked",
    missing: false,
    outdated: false,
    elsewhere: false,
  } as const;

  it("is told apart from one that is not set up, until a run mends it", () => {
    const broken = act(initial(null), { ...looked, damaged: true });
    expect([damaged(broken), unfinished(broken)]).toEqual([true, true]);
    const none = act(initial(null), {
      ...looked,
      missing: true,
      damaged: false,
    });
    expect([damaged(none), unfinished(none)]).toEqual([false, true]);
    const run = act(broken, { type: "enter" }, next, next, next);
    expect([damaged(run), unfinished(run)]).toEqual([false, true]);
    const over = act(run, ...JOBS.flatMap(does));
    expect([damaged(over), unfinished(over)]).toEqual([false, false]);
    const seen = act(over, { type: "finish" });
    expect([damaged(seen), unfinished(seen)]).toEqual([false, false]);
  });
});
