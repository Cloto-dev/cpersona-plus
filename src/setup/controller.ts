// Does what the setup's state machine says is next, and tells it what came of it. It
// lives with the page, not with the setup's screens, so a run goes on while the app's
// screens show and while the window is closed.
import { onReload, reloaded } from "../lang";
import {
  type Commands,
  isMissing,
  type ModelAnswer,
  type RuntimeAnswer,
  type StoreInUse,
} from "./commands";
import {
  due,
  finished,
  initial,
  type Job,
  type Kept,
  kept,
  type Problem,
  type RowId,
  type Run,
  type RunEvent,
  reduce,
  type Setup,
  type SetupEvent,
} from "./machine";

/** Where the setup is remembered across a restart of the app. */
export interface Keep {
  read(): Kept | null;
  write(kept: Kept | null): void;
}

/** How long to wait before looking again at work this app does already. */
const LOOK_AGAIN_MS = 1000;

/** The states in which the command can fetch the model. */
const FETCHABLE = ["absent", "outdated", "incomplete", "damaged"];

export const fetchable = (model: ModelAnswer) =>
  FETCHABLE.includes(model.state);

/** Whether the CPersona asked has a command for the model at all. */
export const answersForModel = (model: ModelAnswer) =>
  model.state === "ready" || fetchable(model);

/** What an error says. The commands answer with `{ reason, detail }`, or with text. */
export function problemOf(error: unknown): Problem {
  if (error && typeof error === "object") {
    const { reason, detail, message } = error as Record<string, unknown>;
    const text = (v: unknown) => (typeof v === "string" ? v : "");
    return {
      reason: text(reason) || "other",
      detail: text(detail) || text(message),
    };
  }
  return { reason: "other", detail: String(error ?? "") };
}

const works = ({ state }: RuntimeAnswer) =>
  state.state === "ready" || state.state === "other_version";

/** Whether the installed CPersona is one that a run keeps: a newer one stays, and an older
 *  one is replaced. */
const keeps = ({ state }: RuntimeAnswer) =>
  state.state === "ready" || (state.state === "other_version" && state.newer);

const ENDED = "cpp-setup-ended";

/** The run that had ended when the window was loaded again, as for another language, and
 *  that the user had yet to see the end of. */
function ended(): Run | null {
  try {
    const run = JSON.parse(sessionStorage.getItem(ENDED) ?? "null");
    sessionStorage.removeItem(ENDED);
    if (run?.rows) return run;
  } catch {
    // A page can be refused all storage.
  }
  return null;
}

export function controller(
  c: Commands,
  keep: Keep,
  wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
) {
  // The window of a language that was just chosen shows the settings, and not a setup that
  // goes on behind them.
  const began = initial(keep.read());
  const run = ended();
  let state: Setup = reloaded() ? { ...began, open: false } : began;
  if (run) state = { ...state, step: 4, before: 4, run };
  onReload(() => {
    if (!state.run || !finished(state.run)) return;
    try {
      sessionStorage.setItem(ENDED, JSON.stringify(state.run));
    } catch {
      // It is lost then.
    }
  });
  const listeners = new Set<() => void>();

  function tell(event: SetupEvent) {
    const next = reduce(state, event);
    if (next === state) return;
    const [was, now] = [kept(state), kept(next)];
    if (JSON.stringify(now) !== JSON.stringify(was)) keep.write(now);
    state = next;
    for (const listener of listeners) listener();
  }

  /** Asks whether CPersona is set up, which also tells the versions there are once a
   *  run has ended. */
  async function askRuntime(): Promise<RuntimeAnswer> {
    const answer = await c.runtimeState();
    const { state, python, cpersona } = answer;
    const newer = state.state === "other_version" && state.newer;
    tell({
      type: "versions",
      python,
      cpersona: newer ? state.installed : cpersona,
    });
    return answer;
  }

  // One question or choice of the store at a time, in the order they were made. Only what
  // came of the last one is told: an earlier one is of the store before a choice, and would
  // let the setup go on before the choice is kept.
  let storeTurn: Promise<unknown> = Promise.resolve();
  let storeAsked = 0;
  function inStoreTurn(work: () => Promise<StoreInUse>, failed: () => void) {
    const mine = ++storeAsked;
    const done = storeTurn.then(work).then(
      (found) => {
        if (mine === storeAsked) tell({ type: "store", found });
        return found;
      },
      (error) => {
        if (mine === storeAsked) failed();
        throw error;
      },
    );
    storeTurn = done.catch(() => {});
    return done;
  }

  const askStore = () =>
    inStoreTurn(c.store, () => tell({ type: "store", found: "failed" }));

  /** Has the choice kept. One that is not kept takes the user back to it, and what there is
   *  to choose is asked for again. */
  const keepStore = (path: string) =>
    inStoreTurn(
      () => c.chooseStore(path),
      () => {
        tell({ type: "unkept" });
        ask();
      },
    );

  // Each job looks first at what is there, so that it can be done again after a
  // failure, a restart of the app, or a page the system ended while its window was
  // closed; what this app's process does already is waited for, not begun again.
  const jobs: Record<Job, (run: Run) => Promise<RunEvent>> = {
    async runtime() {
      for (;;) {
        const now = await askRuntime();
        if (now.running) {
          tell({ type: "runtime", progress: now.running });
          await wait(LOOK_AGAIN_MS);
          continue;
        }
        if (!keeps(now)) {
          try {
            await c.runtimeInstall();
          } catch (e) {
            // Another call was first; another copy of the app is not waited for.
            if (problemOf(e).reason === "busy" && (await askRuntime()).running)
              continue;
            throw e;
          }
        }
        return { type: "done", job: "runtime" };
      }
    },

    async model({ plan, refetch }) {
      // Nothing is fetched that nothing would use.
      if ((await askStore()).search !== "vectors")
        return { type: "absent", job: "model" };
      for (;;) {
        const now = await c.modelStatus(false);
        tell({ type: "asked-model", found: now });
        if (now.running) {
          tell({ type: "model", progress: now.running });
          await wait(LOOK_AGAIN_MS);
          continue;
        }
        if (now.state === "not_set_up")
          throw { reason: "does_not_start", detail: "" };
        if (!answersForModel(now)) return { type: "absent", job: "model" };
        if (now.state === "ready" && !refetch)
          return { type: "done", job: "model" };
        if (plan.declined) return { type: "absent", job: "model" };
        if (!plan.agreed) return { type: "offer", offer: now };
        await c.modelInstall();
        return { type: "done", job: "model" };
      }
    },

    async check() {
      for (;;) {
        const now = await c.modelStatus(true);
        if (now.running) {
          await wait(LOOK_AGAIN_MS);
          continue;
        }
        if (now.state === "ready") return { type: "done", job: "check" };
        if (now.state === "damaged")
          throw { reason: "hash_mismatch", detail: "" };
        throw {
          reason: fetchable(now) ? "incomplete" : "other",
          detail: now.state,
        };
      }
    },

    async apps({ plan, connected }) {
      const now = await c.apps();
      for (const app of plan.apps) {
        if (connected.includes(app)) continue;
        const found = now.find((a) => a.id === app);
        let plugin = found?.plugin;
        // One that was cut off before its plugin was installed is gone on with.
        if (!found?.ours || plugin === "absent" || plugin === "other") {
          tell({ type: "connecting", app });
          try {
            const seen = plan.replaces?.includes(app) ? "other" : "absent";
            const row = await c.connect(app, seen);
            // The answer is what the app's settings hold after the change.
            if (row?.ours === false) throw { reason: "failed", detail: "" };
            plugin = row?.plugin;
          } catch (e) {
            // The connection stays without the plugin, and memory works. The screen that
            // connects the apps offers to install it.
            if (problemOf(e).reason !== "plugin") throw e;
            tell({ type: "connected", app, left: "plugin" });
            continue;
          }
        }
        tell({
          type: "connected",
          app,
          ...(plugin === "unapproved" && { left: plugin }),
        });
      }
      return { type: "done", job: "apps" };
    },

    async service() {
      const service = await c.startService();
      return service === "running"
        ? { type: "done", job: "service" }
        : { type: "absent", job: "service", why: service };
    },
  };

  /** The row a job failed at: a setup of CPersona names its stage. */
  function rowOf(job: Job, error: unknown): RowId {
    if (job !== "runtime") return job;
    const stage = (error as { stage?: unknown } | null)?.stage;
    return stage === "packages" || stage === "launcher" ? "cpersona" : "python";
  }

  async function attempt(job: Job, run: Run): Promise<RunEvent> {
    try {
      return await jobs[job](run);
    } catch (error) {
      if (isMissing(error)) return { type: "absent", job };
      const problem = problemOf(error);
      const app = state.run?.app;
      return {
        type: "failed",
        job,
        row: rowOf(job, error),
        problem: app ? { ...problem, app } : problem,
      };
    }
  }

  let driving = false;
  async function drive() {
    if (driving) return;
    driving = true;
    for (let job = due(state.run); job && state.run; job = due(state.run)) {
      tell({ type: "begin", job });
      tell(await attempt(job, state.run));
    }
    driving = false;
  }

  /** What the step that shows needs to know. */
  function ask() {
    if (state.keeping) keepStore(state.keeping);
    // Asked anew each time its own step shows, which is where it is told.
    else if (state.step === 1 || typeof state.store === "string") askStore();
    if (state.step <= 2)
      c.modelStatus(false).then(
        (found) => tell({ type: "asked-model", found }),
        (e) =>
          tell({
            type: "asked-model",
            found: isMissing(e) ? "missing" : "failed",
          }),
      );
    if (state.step === 3)
      c.apps().then(
        (found) => tell({ type: "apps", found }),
        () => tell({ type: "apps", found: "failed" }),
      );
    // A run that goes on asks for the versions itself; one that had stopped does not.
    if (state.step === 4 && !state.versions && !due(state.run))
      askRuntime().catch(() => {});
  }

  /** Whether an AI app may be using a CPersona of another install, also one on a server, or a
   *  service runs or is kept stopped. The store chosen in a setup that was not finished tells
   *  nothing of that. The app's screens are left for the setup only when it is known that there
   *  is nothing, so a sign of a connector is enough here. */
  async function elsewhere(): Promise<boolean> {
    try {
      const [{ stores }, apps] = await Promise.all([c.stores(), c.apps()]);
      return (
        stores.some((s) => s.running || s.held) ||
        apps.some((a) => a.ours || a.other || a.unreadable || a.remote)
      );
    } catch {
      return true;
    }
  }

  /** Whether the setup is needed. A look that fails leaves the app's screens. */
  let looking = false;
  let known = false;
  async function look() {
    if (known || looking || state.run) return;
    looking = true;
    try {
      const now = await askRuntime();
      known = works(now);
      const missing = now.state.state === "not_set_up";
      send({
        type: "looked",
        missing,
        damaged: !known && !missing,
        outdated: known && !keeps(now),
        elsewhere: missing && (await elsewhere()),
      });
    } catch {
      // Nothing is known, so nothing is offered.
    } finally {
      looking = false;
    }
  }

  function send(event: SetupEvent) {
    const { open, step } = state;
    tell(event);
    if (state.leaving && state.keeping) keepStore(state.keeping);
    else if (state.open && (!open || step !== state.step)) ask();
    drive();
  }

  c.onRuntime((progress) => tell({ type: "runtime", progress }));
  c.onModel((progress) => tell({ type: "model", progress }));
  drive();

  return {
    get: () => state,
    on(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    send,
    /** The app's window opened. */
    shown() {
      send({ type: "shown" });
      if (state.open) ask();
      look();
    },
  };
}
