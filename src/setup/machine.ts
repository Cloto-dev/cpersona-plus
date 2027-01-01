// The first-run setup as a state machine: what the screens show, and what is to be
// done next. It does nothing itself; controller.ts does what it says and tells it what
// came of it.
//
// One rule covers whatever can go wrong. The run is a list of jobs, done in order, one
// at a time. Each job looks at what is there before it changes anything, so it can be
// done again at any time. A job that fails stops the run at its own row, with the
// reason, until the user tries again, which starts from that job. What this build or
// the installed CPersona cannot do is marked so and the run goes on without it. A run
// that did not finish is remembered: one that was at work when the app ended goes on
// when it starts, and one that had stopped still waits for the user.
//
// And one rule covers when the screens show. They come by themselves for work that goes
// on, for what the user has not seen of it, and for someone with no CPersona at all.
// Once the user left them with nothing at work, only the user opens them again.
import { APPS, type AppId } from "../connections/apps";
import type {
  AppRow,
  ModelAnswer,
  ModelProgress,
  RuntimeProgress,
  StoreInUse,
} from "./commands";

/** What a run does, in order. */
export const JOBS = ["runtime", "model", "check", "apps", "service"] as const;
export type Job = (typeof JOBS)[number];

/** The rows of the last step's table. Python and CPersona are set up by one job. */
export type RowId =
  "python" | "cpersona" | "model" | "check" | "apps" | "service";
const ROWS: Record<Job, readonly RowId[]> = {
  runtime: ["python", "cpersona"],
  model: ["model"],
  check: ["check"],
  apps: ["apps"],
  service: ["service"],
};

/** How much of a row is done; `total` is null while it is not known. */
export interface Amount {
  done: number;
  total: number | null;
  unit: "bytes" | "packages";
}

/** Why a job stopped: a word for the reason, and what the program that failed said. */
export interface Problem {
  reason: string;
  detail: string;
  /** The AI app that could not be connected. */
  app?: AppId;
}

/** What is left to do in an AI app that was connected: the plugin that comes with the
 *  connection could not be installed, or its hooks wait for the user's approval. */
export type Left = "plugin" | "unapproved";

export type Row =
  | { at: "wait" }
  /** `amount` is null while there is none to tell. */
  | { at: "run"; amount: Amount | null }
  | { at: "done" }
  /** This build, or the installed CPersona, cannot do it; `why` where that differs. */
  | { at: "absent"; why?: string }
  | { at: "failed"; problem: Problem };

/** What the user chose before the run. */
export interface Plan {
  apps: AppId[];
  /** Those of them whose row said that another marketplace's plugin is removed. */
  replaces?: AppId[];
  /** The user agreed to the download of the model, having seen what it fetches. */
  agreed: boolean;
  /** The user goes on without that download. */
  declined?: boolean;
  /** The run only puts the CPersona this app comes with in the place of an older one, which
   *  works until then. */
  update?: boolean;
}

export interface Run {
  /** The same object for as long as it is the same run. */
  mark: object;
  plan: Plan;
  rows: Record<RowId, Row>;
  /** What the download would fetch, while the user has yet to agree to it. */
  offer: ModelAnswer | null;
  /** The AI app being connected. */
  app: AppId | null;
  /** The AI apps found connected in this run. A connection removed since then was
   *  removed by the user, and is not made again. */
  connected: AppId[];
  /** What is left to do in those. */
  still: { app: AppId; left: Left }[];
  /** The model's files were found damaged, so they are fetched again although the
   *  command calls them ready: its quick answer compares only their sizes. */
  refetch: boolean;
}

const WAIT: Row = { at: "wait" };
const DONE: Row = { at: "done" };

export function begun(plan: Plan): Run {
  // An update fetches no model: the settings offer that.
  const model = plan.update ? DONE : WAIT;
  return {
    mark: {},
    plan,
    rows: {
      python: WAIT,
      cpersona: WAIT,
      model,
      check: model,
      // With no app chosen there is nothing to do, and the row is not shown.
      apps: plan.apps.length ? WAIT : DONE,
      service: WAIT,
    },
    offer: null,
    app: null,
    connected: [],
    still: [],
    refetch: false,
  };
}

const settled = (row: Row) => row.at === "done" || row.at === "absent";

/** The job the run is at; null when there is none left. */
function current(run: Run): Job | null {
  return (
    JOBS.find((job) => !ROWS[job].every((r) => settled(run.rows[r]))) ?? null
  );
}

/** The row the run is at; null when it is finished. */
export function currentRow(run: Run): RowId | null {
  const job = current(run);
  return job && (ROWS[job].find((r) => !settled(run.rows[r])) ?? null);
}

export const finished = (run: Run) => current(run) === null;

export const failed = (run: Run) =>
  Object.values(run.rows).some((r) => r.at === "failed");

/** The job to do now; null while the run waits for the user, or is finished. */
export function due(run: Run | null): Job | null {
  return run && !failed(run) && !run.offer ? current(run) : null;
}

export type RunEvent =
  | { type: "begin"; job: Job }
  | { type: "runtime"; progress: RuntimeProgress }
  | { type: "model"; progress: ModelProgress }
  | { type: "connecting"; app: AppId }
  | { type: "connected"; app: AppId; left?: Left }
  | { type: "done"; job: Job }
  | { type: "absent"; job: Job; why?: string }
  | { type: "failed"; job: Job; row: RowId; problem: Problem }
  | { type: "offer"; offer: ModelAnswer }
  | { type: "agree" }
  | { type: "decline" }
  | { type: "retry" };

/** `run` with the rows of `jobs` set to `row`. */
function set(run: Run, jobs: readonly Job[], row: Row): Run {
  const rows = { ...run.rows };
  for (const job of jobs) for (const id of ROWS[job]) rows[id] = row;
  return { ...run, rows };
}

/** What a check says of files that were read, or are not all there: they have to be
 *  fetched. A check that could not be made says nothing of them. */
const BAD_FILES = ["hash_mismatch", "incomplete"];

function amountOf(p: RuntimeProgress): Amount | null {
  return p.done !== null && p.total !== null && p.unit
    ? { done: p.done, total: p.total, unit: p.unit }
    : null;
}

export function advance(run: Run, event: RunEvent): Run {
  const at = due(run);
  switch (event.type) {
    case "begin": {
      if (event.job !== at) return run;
      const [first] = ROWS[at];
      return {
        ...run,
        rows: { ...run.rows, [first]: { at: "run", amount: null } },
      };
    }
    // A report that comes after its job ended says nothing about the next one.
    case "runtime": {
      if (at !== "runtime") return run;
      const row: Row = { at: "run", amount: amountOf(event.progress) };
      return {
        ...run,
        rows:
          event.progress.stage === "python"
            ? { ...run.rows, python: row }
            : { ...run.rows, python: DONE, cpersona: row },
      };
    }
    case "model": {
      if (at !== "model") return run;
      const { received, total, stage } = event.progress;
      return set(run, ["model"], {
        at: "run",
        amount:
          stage === "download"
            ? { done: received, total, unit: "bytes" }
            : null,
      });
    }
    case "connecting":
      return at === "apps" ? { ...run, app: event.app } : run;
    case "connected":
      return at === "apps"
        ? {
            ...run,
            app: null,
            connected: [...run.connected, event.app],
            still: event.left
              ? [...run.still, { app: event.app, left: event.left }]
              : run.still,
          }
        : run;
    case "done":
      return event.job === at ? set(run, [at], DONE) : run;
    case "absent":
      if (event.job !== at) return run;
      // Without the model's command there are no files to check either.
      return set(run, at === "model" ? ["model", "check"] : [at], {
        at: "absent",
        ...(event.why && { why: event.why }),
      });
    case "failed": {
      if (event.job !== at) return run;
      const rows = { ...run.rows };
      for (const id of ROWS[at]) {
        if (id === event.row) {
          rows[id] = { at: "failed", problem: event.problem };
          break;
        }
        rows[id] = DONE;
      }
      return { ...run, rows, app: null };
    }
    case "offer":
      return at === "model"
        ? { ...set(run, ["model"], WAIT), offer: event.offer }
        : run;
    case "agree":
      return run.offer
        ? { ...run, offer: null, plan: { ...run.plan, agreed: true } }
        : run;
    case "decline":
      return run.offer
        ? {
            ...set(run, ["model", "check"], { at: "absent" }),
            offer: null,
            plan: { ...run.plan, declined: true },
          }
        : run;
    case "retry": {
      const stop = stopOf(run);
      if (!stop) return run;
      const { row, problem } = stop;
      if (row === "check" && BAD_FILES.includes(problem.reason))
        return { ...set(run, ["model", "check"], WAIT), refetch: true };
      return set(run, [JOBS.find((j) => ROWS[j].includes(row)) as Job], WAIT);
    }
  }
}

/** An answer of the app's process: not there yet, there, or it could not be had. */
export type Asked<T> = "asking" | "failed" | T;

export type Step = 1 | 2 | 3 | 4;

/** What the first step has the user choose between, where a store is there already. */
export type StoreChoice = "existing" | "new";

export interface Setup {
  /** The setup's screens show in place of the app's. */
  open: boolean;
  /** The app's own CPersona is not there or does not start. */
  needed: boolean;
  /** It is there and does not start. */
  damaged: boolean;
  /** It is there and is older than the one this app comes with. */
  outdated: boolean;
  /** It is known to have worked before the run: what the run does is no need. */
  works: boolean;
  step: Step;
  /** The step shown before this one. */
  before: Step;
  /** The versions there are once a run has ended. */
  versions: { python: string; cpersona: string } | null;
  store: Asked<StoreInUse>;
  /** The store the user picked where there is a choice; null before they picked one, and
   *  once the pick is kept: the store in use tells it then. */
  pickedStore: StoreChoice | null;
  /** The path of the chosen store while the app's process is asked to keep the choice. The
   *  setup goes no further before it did, as all that follows is done for that store. */
  keeping: string | null;
  /** The last choice could not be kept. */
  unkept: boolean;
  /** "missing": this build has no command for the model. */
  model: Asked<ModelAnswer> | "missing";
  apps: Asked<AppRow[]>;
  pick: Record<AppId, boolean>;
  /** The user agreed to the model's download at its step, or goes on without it. */
  agreed: boolean;
  declined: boolean;
  run: Run | null;
  /** The user left the screens while nothing was at work. */
  left: boolean;
  /** The store that was chosen before the steps, where CPersona worked already; null until
   *  they changed it, and once a run began. Leaving the steps goes back to it. */
  was: string | null;
  /** The steps close as soon as that is done. */
  leaving: boolean;
  /** The app was just updated because the user asked for it, which was to update CPersona too:
   *  that is done by itself where the first look finds an older one. */
  follows: boolean;
}

export type SetupEvent =
  | RunEvent
  /** The window opened. */
  | { type: "shown" }
  /** Whether the app's CPersona is set up, and whether another install already
   *  serves an AI app. */
  | {
      type: "looked";
      missing: boolean;
      damaged: boolean;
      outdated: boolean;
      elsewhere: boolean;
    }
  /** The app was just updated, as the user had asked. */
  | { type: "updated" }
  | { type: "versions"; python: string; cpersona: string }
  | { type: "store"; found: Asked<StoreInUse> }
  | { type: "pick-store"; store: StoreChoice }
  /** The choice of store could not be kept. */
  | { type: "unkept" }
  | { type: "asked-model"; found: Setup["model"] }
  | { type: "apps"; found: Asked<AppRow[]> }
  | { type: "pick"; app: AppId; on: boolean }
  /** `agreed`: the button pressed said that it downloads the model; `declined`: that it goes
   *  on without. */
  | { type: "next"; agreed: boolean; declined?: boolean }
  | { type: "back" }
  | { type: "leave" }
  | { type: "enter" }
  /** The setup is gone through once more, to choose another store. */
  | { type: "again" }
  | { type: "finish" };

/** Where a run stopped, and what it had not been able to do before that. */
export interface Stop {
  row: RowId;
  problem: Problem;
  absent: RowId[];
}

/** What is remembered of the setup across a restart of the app. */
export interface Kept {
  /** What the run that is not finished has still to do; null when there is none. */
  plan: Plan | null;
  /** Null for a run that had not stopped. */
  stop: Stop | null;
  left: boolean;
  /** The app's CPersona worked before the run. */
  works?: boolean;
  /** It is older than the one this app comes with. */
  outdated?: boolean;
  /** What the run connected, and what is left to do in those; absent for nothing. */
  connected?: AppId[];
  still?: Run["still"];
}

const ROW_IDS: readonly RowId[] = JOBS.flatMap((job) => ROWS[job]);

function stopOf(run: Run): Stop | null {
  for (const id of ROW_IDS) {
    const row = run.rows[id];
    if (row.at === "failed")
      return {
        row: id,
        problem: row.problem,
        absent: ROW_IDS.filter((r) => run.rows[r].at === "absent"),
      };
  }
  return null;
}

/** The run `plan` was chosen for, as it stood at `stop`. */
function resumed(plan: Plan, { stop, connected = [], still = [] }: Kept): Run {
  const run = { ...begun(plan), connected, still };
  if (!stop) return run;
  const rows = { ...run.rows };
  for (const id of ROW_IDS.slice(0, ROW_IDS.indexOf(stop.row)))
    rows[id] = stop.absent.includes(id) ? { at: "absent" } : DONE;
  rows[stop.row] = { at: "failed", problem: stop.problem };
  return { ...run, rows };
}

/** The setup as the app starts, going on with what was `kept` of it. */
export function initial(kept: Kept | null): Setup {
  const run = kept?.plan ? resumed(kept.plan, kept) : null;
  const left = kept?.left ?? false;
  return {
    open: run !== null && !left,
    needed: run !== null && !kept?.works,
    damaged: false,
    outdated: kept?.outdated === true,
    works: kept?.works === true,
    step: run ? 4 : 1,
    before: run ? 4 : 1,
    versions: null,
    store: "asking",
    pickedStore: null,
    keeping: null,
    unkept: false,
    model: "asking",
    apps: "asking",
    pick: {
      code: true,
      codex: true,
      desktop: true,
      cursor: false,
      agy: false,
      grok: false,
    },
    agreed: run?.plan.agreed ?? false,
    declined: run?.plan.declined ?? false,
    run,
    left,
    was: null,
    leaving: false,
    follows: false,
  };
}

/** The option that is chosen at the first step: the one the user picked, else the store in
 *  use. Null where there is nothing to choose, or that is not known. */
export function storeChoice(
  state: Pick<Setup, "store" | "pickedStore">,
): StoreChoice | null {
  const { store, pickedStore } = state;
  if (typeof store === "string" || !store.existing) return null;
  const inUse = store.path === store.existing.path ? "existing" : "new";
  return pickedStore ?? inUse;
}

/** The path of the store the first step has chosen: the one it shows, where there is none
 *  to choose from. */
const chosenPath = (store: StoreInUse, choice: StoreChoice | null) =>
  !store.existing
    ? store.path
    : choice === "existing"
      ? store.existing.path
      : store.new.path;

/** Whether the setup can connect `app`. It is asked before CPersona is set up, so
 *  that it is not set up yet is no obstacle. */
export function connectable(app: AppRow): boolean {
  if (!app.present || app.ours || app.other || app.unreadable) return false;
  return !app.blocked || app.blocked === "not_set_up";
}

/** The AI apps the run is to connect. */
export function picked(state: Setup): AppId[] {
  if (typeof state.apps === "string") return [];
  return state.apps
    .filter((a) => connectable(a) && state.pick[a.id])
    .map((a) => a.id);
}

/** Those of them whose other plugin their rows said is removed. */
function replaced(state: Setup): AppId[] {
  if (typeof state.apps === "string") return [];
  const others = state.apps.filter((a) => a.plugin === "other");
  return picked(state).filter((id) => others.some((a) => a.id === id));
}

/** What to remember of the setup, should the app end now; null when nothing. */
export function kept({ run, left, works, outdated }: Setup): Kept | null {
  if (!run || finished(run))
    return left ? { plan: null, stop: null, left } : null;
  const { plan, connected, still } = run;
  const apps = plan.apps.filter((app) => !connected.includes(app));
  return {
    plan: { ...plan, apps },
    stop: stopOf(run),
    left,
    ...(works && { works }),
    ...(outdated && { outdated }),
    ...(connected.length && { connected }),
    ...(still.length && { still }),
  };
}

/** What `text` holds of a setup, or null when it holds none. */
export function readKept(text: string | null): Kept | null {
  const list = (v: unknown): v is unknown[] => Array.isArray(v);
  const known = (ids: unknown[]) =>
    APPS.map((a) => a.id).filter((id) => ids.includes(id));
  try {
    const { plan, stop, left, works, outdated, connected, still } = JSON.parse(
      text ?? "null",
    ) as Kept;
    if (plan && !list(plan.apps)) return null;
    // One that stopped somewhere unknown must not go on by itself.
    if (
      stop &&
      !(ROW_IDS.includes(stop.row) && list(stop.absent) && stop.problem)
    )
      return null;
    if (!plan) return left ? { plan: null, stop: null, left: true } : null;
    return {
      plan: {
        apps: known(plan.apps),
        ...(list(plan.replaces) && { replaces: known(plan.replaces) }),
        agreed: plan.agreed === true,
        ...(plan.declined === true && { declined: true }),
        ...(plan.update === true && { update: true }),
      },
      stop: stop ?? null,
      left: left === true,
      ...(works === true && { works }),
      ...(outdated === true && { outdated }),
      ...(list(connected) && { connected: known(connected) }),
      ...(list(still) && {
        still: still.filter(
          (s) =>
            known([s?.app]).length > 0 &&
            (s.left === "plugin" || s.left === "unapproved"),
        ),
      }),
    };
  } catch {
    return null;
  }
}

/** Whether there is still something for the setup to do. A finished run whose last screen
 *  waits to be seen has nothing. */
export const unfinished = ({ needed, run }: Setup) =>
  needed && !(run && finished(run));

/** Whether the app's CPersona is there and does not start. While a run is there, it is the
 *  run that says how that stands. */
export const damaged = (state: Setup) => state.damaged && !state.run;

/** What the app's screens read again after: a run can go on behind them, and it connects AI
 *  apps and starts the service. */
export const stage = ({ needed, run }: Setup) =>
  run && !finished(run) ? "runs" : needed ? "needed" : "done";

/** Whether there is something to open the setup for: it has to be done, a run of it goes on
 *  or stopped, or it can put a newer CPersona in place. */
const wanted = ({ needed, outdated, run }: Setup) =>
  needed || outdated || run !== null;

/** Whether the app's screens offer the setup: it is not shown, and not done. */
export const offered = (state: Setup) => !state.open && wanted(state);

/** Whether what the setup has to do, or does, is only to put the CPersona this app comes
 *  with in the place of an older one. */
export const updates = ({ open, outdated, run }: Setup) =>
  run ? run.plan.update === true : outdated && !open;

/** Whether a new start of the app would take something from the user: what they chose at the
 *  steps, with the way back to the store there was before, or a run that is at work. One that
 *  stopped is remembered, and keeps nobody from a newer app, which can be what mends it. */
export const holds = ({ open, step, run }: Setup) =>
  (open && step !== 4) || due(run) !== null;

const go = (state: Setup, step: Step): Setup => ({
  ...state,
  step,
  before: state.step,
});

function next(state: Setup, agreed: boolean, declined: boolean): Setup {
  switch (state.step) {
    case 1: {
      const { store } = state;
      if (typeof store === "string") return go(state, 2);
      // The AI apps' rows are told for a store, so those of another are not shown.
      return {
        ...go(state, 2),
        keeping: chosenPath(store, storeChoice(state)),
        was: state.was ?? (state.works && !state.run ? store.path : null),
        unkept: false,
        apps: "asking",
      };
    }
    case 2:
      return state.keeping ? state : { ...go(state, 3), agreed, declined };
    case 3: {
      const replaces = replaced(state);
      return {
        ...go(state, 4),
        needed: !state.works,
        was: null,
        run: begun({
          apps: picked(state),
          ...(replaces.length && { replaces }),
          agreed: state.agreed,
          ...(state.declined && { declined: true }),
        }),
      };
    }
    case 4:
      return state;
  }
}

const pathOf = (store: Setup["store"]) =>
  typeof store === "string" ? null : store.path;

/** The app's screens again, with the setup as it is. */
const left = (state: Setup): Setup => ({
  ...state,
  open: false,
  left: due(state.run) === null,
  was: null,
  leaving: false,
});

/** The app's screens again; the next setup starts from its first step. */
const closed = (state: Setup): Setup => ({
  ...state,
  open: false,
  needed: false,
  damaged: false,
  outdated: false,
  works: true,
  step: 1,
  before: 1,
  run: null,
  was: null,
  leaving: false,
  left: false,
  pickedStore: null,
});

/** Goes on with the update of the app, once it is known what CPersona there is. */
function follow(state: Setup): Setup {
  if (!state.follows || !(state.works || state.needed)) return state;
  const known = { ...state, follows: false };
  return updates(known) ? reduce(known, { type: "enter" }) : known;
}

export function reduce(state: Setup, event: SetupEvent): Setup {
  switch (event.type) {
    case "shown":
      return state.run && !finished(state.run) && !state.left
        ? { ...state, open: true }
        : state;
    case "updated":
      // What is remembered of a setup waits for the user or goes on by itself, as ever.
      return state.run ? state : follow({ ...state, follows: true });
    case "looked":
      return follow({
        ...state,
        needed: event.missing || event.damaged,
        damaged: event.damaged,
        outdated: event.outdated,
        works: !event.missing && !event.damaged,
        // Someone whose memory already works through another install, or who had it
        // working until now, is not taken away from it: the app's screens offer the
        // setup instead.
        open: state.open || (event.missing && !event.elsewhere && !state.left),
      });
    case "versions":
      return {
        ...state,
        versions: { python: event.python, cpersona: event.cpersona },
      };
    case "store": {
      const { store, keeping, pickedStore } = state;
      if (state.leaving)
        return left({
          ...state,
          store: event.found,
          keeping: null,
        });
      // Back at the first step, the user can have picked the other one meanwhile.
      const kept =
        typeof store !== "string" &&
        keeping === chosenPath(store, storeChoice(state));
      return {
        ...state,
        store: event.found,
        keeping: null,
        pickedStore: kept ? null : pickedStore,
      };
    }
    case "pick-store":
      return { ...state, pickedStore: event.store, unkept: false };
    case "unkept":
      return {
        ...(state.step === 2 ? go(state, 1) : state),
        keeping: null,
        unkept: true,
        // The steps can then be left as they are.
        ...(state.leaving && { leaving: false, was: null }),
      };
    case "asked-model":
      return { ...state, model: event.found };
    case "apps":
      return { ...state, apps: event.found };
    case "pick":
      return { ...state, pick: { ...state.pick, [event.app]: event.on } };
    case "next":
      return next(state, event.agreed, event.declined === true);
    case "back":
      // From a run only once it has failed: the choices can then be changed, and the
      // next run starts over with them.
      if (state.step === 1 || (state.step === 4 && !canGoBack(state)))
        return state;
      return go(state, (state.step - 1) as Step);
    case "leave": {
      const { was, keeping, store } = state;
      if (was === null || was === (keeping ?? pathOf(store)))
        return left(state);
      return { ...state, keeping: was, leaving: true };
    }
    case "enter":
      if (!wanted(state)) return state;
      if (!updates(state) || state.run)
        return { ...state, open: true, left: false };
      return {
        ...go(state, 4),
        before: 4,
        open: true,
        left: false,
        run: begun({ apps: [], agreed: false, update: true }),
      };
    case "again": {
      // A run is gone on with: one that failed has the way back to the choice. An update has
      // not, and the setup does what it would have done.
      const { run } = state;
      const keeps = run && !(run.plan.update && failed(run));
      return {
        ...state,
        open: true,
        left: false,
        // Picked anew, from what there is now.
        ...(!keeps && {
          run: null,
          step: 1,
          before: 1,
          pickedStore: null,
        }),
      };
    }
    case "finish":
      return state.run && finished(state.run) ? closed(state) : state;
    default: {
      if (!state.run) return state;
      const run = advance(state.run, event);
      if (run === state.run) return state;
      if (!finished(run)) return { ...state, run };
      if (state.open) return { ...state, run, needed: false, outdated: false };
      // Finished behind the app's screens: there is nobody to press the last button. What is
      // left for the user to do is still offered to be read.
      return run.still.length ? { ...state, run } : closed(state);
    }
  }
}

/** Whether the run can be left for the steps before it. */
export const canGoBack = ({ run }: Setup) =>
  run !== null && failed(run) && !run.plan.update;
