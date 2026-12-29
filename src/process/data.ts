// What the process screen shows of each store and of the embedding server, and what
// it can do to them, worked out from what the app's process found.
import { W } from "../words";

const SAYS = W.process;

/** What the app can ask of a service: to stop until its next use, to stop until it
 *  is started, or to start. */
export type Verb = "pause" | "hold" | "start";

/** What the app does to a service, or could not do. */
export interface Act {
  verb: Verb;
  /** "busy": not done, as a service is having vectors made. */
  stage: "doing" | "failed" | "busy";
}

/** Which of the two commands the CPersona the app set up has: neither while none is
 *  set up, and until it has said. */
export interface Verbs {
  hold: boolean;
  start: boolean;
}

/** A store as the app's process lists it. */
export interface Store {
  path: string;
  /** The user chose it in the setup: it is the one the memory screens show. */
  chosen: boolean;
  /** Only AI apps whose CPersona has no local service are known to use it, so none of them
   *  has one started. */
  old: boolean;
  /** The CPersona version its service runs; known only while it runs. */
  version: string | null;
  /** The memory it takes, in bytes; known only while it runs. */
  memory: number | null;
  /** That is older than the newest CPersona the app has. */
  behind: boolean;
  running: boolean;
  /** When its service started, in seconds since 1970; from a record left behind
   *  when it does not run now. */
  started_at: number | null;
  /** When a server last opened it (an ISO 8601 time in UTC); none for a store no
   *  server has opened yet. */
  last_used: string | null;
  /** Whether the user keeps its service stopped. */
  held: boolean;
  /** Whether CPersona would hold it, and whether it would start it. */
  holdable: boolean;
  startable: boolean;
  act: Act | null;
}

/** The embedding server, one for every store of the user. */
export interface Embedding {
  running: boolean;
  version: string | null;
  memory: number | null;
  /** Whether the user keeps it stopped. */
  held: boolean;
  /** Whether the CPersona the app set up has the commands that hold it and start it. */
  holdable: boolean;
  startable: boolean;
  act: Act | null;
}

/** What the `services` command answers. */
export interface Stores {
  home: string;
  stores: Store[];
  /** None until one has run for this user. */
  embedding: Embedding | null;
  verbs: Verbs;
}

/** A state of a service or a server, as the design prototype names them. */
export type ProcessState = "running" | "stopped" | "paused" | "starting";

/** The word for each. "stopped" is 待機中 and "paused" is 停止中. */
export const SWORD = SAYS.states;

/** Whether the service waits for a next use that no AI app starts it at. */
const unstarted = (store: Store): boolean =>
  serviceState(store) === "stopped" && store.old;

/** The word for the state of a store's service. */
export const serviceWord = (store: Store): string =>
  unstarted(store) ? SAYS.unstarted : SWORD[serviceState(store)];

/**
 * The state of a store's service, or of the embedding server. One that runs is said to
 * run even when its store is held: an AI app of an older CPersona, which does not know the
 * hold, started it. One that does not run and is not held starts again when it is next
 * used.
 */
export function serviceState(
  of: Pick<Store, "running" | "act" | "held">,
): ProcessState {
  if (of.running) return "running";
  if (of.act?.verb === "start" && of.act.stage === "doing") return "starting";
  return of.held ? "paused" : "stopped";
}

/** Memory as the system's monitor writes it, in powers of 1024: whole MB, and from 1GB on
 *  GB with one decimal. */
export function memoryText(bytes: number): string {
  const mb = Math.round(bytes / 1024 ** 2);
  return mb < 1024 ? SAYS.mb(`${mb}`) : SAYS.gb((bytes / 1024 ** 3).toFixed(1));
}

/** The line of the service's or the embedding server's row while nothing is wrong: its
 *  state, with the version and the memory, which are known while it runs. */
export function serviceLine(of: Store | Embedding): string {
  const state = serviceState(of);
  if (state === "running")
    return SAYS.running(of.version, of.memory ? memoryText(of.memory) : null);
  // The embedding server waits for more than the next use of a memory, so nothing is said of
  // its wait.
  if (!("path" in of))
    return state === "paused" ? SAYS.embeddingHeld : SWORD[state];
  return unstarted(of) ? SAYS.unstarted : SAYS.lines[state];
}

/** Whether a service runs although it is kept stopped: an AI app of a CPersona that does not
 *  know the hold started it. The apps of one that does still go without it. While the app
 *  stops the service the two can differ only for a moment. */
function runsWhileHeld(of: Store | Embedding): boolean {
  const stopping = of.act?.stage === "doing" && of.act.verb !== "start";
  return of.running && of.held && !stopping;
}

/** What `of` is once the user has pressed a button for `verb`: the app's process does
 *  not say so before it is asked again. */
export function pressed<T extends Store | Embedding>(
  of: T,
  verb: Verb | undefined,
): T {
  return verb ? { ...of, act: { verb, stage: "doing" } } : of;
}

/** What is said of an act that was not done. It is what came of the last try, not what
 *  holds now, as it stays until the next one. */
export function failure(act: Act | null): string | null {
  if (act?.stage === "busy") return SAYS.notPausedBusy;
  return act?.stage === "failed" ? SAYS.notDone[act.verb] : null;
}

/** A button for a service. `to` is the state it leads to, which its id carries. */
export interface Control {
  verb: Verb;
  label: string;
  to: ProcessState;
  primary?: boolean;
  /** It only waits for what the app does to the service now. */
  disabled: boolean;
}

/**
 * What can be done with a store's service or the embedding server, the most wanted first. A
 * pause is asked of the service itself; holding and starting take a CPersona that can
 * (`verbs`, and for the embedding server what it says itself) and a store it would do it for,
 * and are left out without. While the app is at work on the service, none can be
 * pressed. A service that runs while its store is held has the
 * held store's button to start it, which lifts the hold, in the place of the pause, which
 * would not.
 */
export function serviceControls(
  of: Store | Embedding,
  verbs: Verbs,
): Control[] {
  const disabled = of.act?.stage === "doing";
  const pause: Control = {
    verb: "pause",
    label: SAYS.verbs.pause,
    to: "stopped",
    disabled,
  };
  const hold: Control = {
    verb: "hold",
    label: SAYS.verbs.hold,
    to: "paused",
    disabled,
  };
  const start: Control = {
    verb: "start",
    label: SAYS.verbs.start,
    to: "running",
    primary: true,
    disabled,
  };
  const can: Record<Verb, boolean> = {
    pause: true,
    // One that could not be started again from here is not offered to be stopped.
    hold: verbs.hold && of.holdable && (of.running || of.startable),
    start: verbs.start && of.startable,
  };
  const offered: Record<ProcessState, Control[]> = {
    running: runsWhileHeld(of) && can.start ? [start, hold] : [hold, pause],
    paused: [start],
    starting: [start],
    stopped: [start, hold],
  };
  return offered[serviceState(of)].filter((c) => can[c.verb]);
}

/** How the app's own CPersona stands, which is what starts and stops the services: whether
 *  the setup has something to do for it, whether that is because it does not start, and
 *  whether it is older than the one this app comes with. */
export interface Own {
  needed: boolean;
  damaged: boolean;
  outdated: boolean;
}

/** What helps a service: a start with the CPersona the app set up, that one replaced by the
 *  one this app comes with, the setup, or a newer CPersona in the AI apps that use it. */
export type Way = "renew" | "update" | "setup" | "connections";

/** What is wrong with a service, and what helps. */
interface Stuck {
  why: string;
  way: Way;
}

/** Why the service of `store`, which does not run, is not started by itself, or cannot be
 *  from here. Nothing is said of one whose settings CPersona does not know: its next use
 *  starts it, as any that waits. Nor of one whose CPersona was not asked yet. */
export function notStarted(
  store: Pick<Store, "running" | "act" | "held" | "old" | "startable">,
  verbs: Verbs,
  own: Own,
): Stuck | null {
  const state = serviceState(store);
  if (state === "running" || state === "starting") return null;
  if (!verbs.start && own.outdated && store.startable)
    return { why: SAYS.stuck.outdated, way: "update" };
  if (!verbs.start && !own.outdated && own.needed)
    return {
      why: own.damaged ? SAYS.stuck.damaged : SAYS.stuck.notSetUp,
      way: "setup",
    };
  if (store.old && !store.held)
    return { why: SAYS.stuck.oldApps, way: "connections" };
  return null;
}

/** Why no store is listed, and what helps: no service runs, and no AI app's settings have a
 *  CPersona here open one. One on the network can be in use all the same. */
export function noStore({ needed, damaged }: Own): Stuck {
  if (needed)
    return {
      why: damaged ? SAYS.noStore.damaged : SAYS.noStore.notSetUp,
      way: "setup",
    };
  return { why: SAYS.noStore.unused, way: "connections" };
}

/** The same of a service that runs an older CPersona than the app has. */
export function behind(store: Store, verbs: Verbs, own: Own): Stuck | null {
  if (!store.running || !store.behind) return null;
  return {
    why: SAYS.stuck.behind,
    way: own.outdated
      ? "update"
      : verbs.start && store.startable
        ? "renew"
        : own.needed
          ? "setup"
          : "connections",
  };
}

/** The same of the start that was to put the app's CPersona in the place of an older one:
 *  that one still runs. */
const notReplaced = ({ running, behind, act }: Store): string | null =>
  running && behind && act?.verb === "start" && act.stage === "failed"
    ? SAYS.notUpdated
    : null;

/** The hold is left while the service runs. */
const leftHeld = (of: Store | Embedding): string | null =>
  runsWhileHeld(of) ? SAYS.stuck.leftHeld : null;

/** The one line of a row, and whether it says what is wrong. */
export interface Line {
  line: string;
  warn: boolean;
}

/**
 * The line of a store's service, and the way out of what is wrong with it. Of several
 * problems the line has the one to be told of first. While the app is at work on the service
 * it tells of none, as that may be what is being put right.
 */
export function serviceRow(
  store: Store,
  verbs: Verbs,
  own: Own,
): Line & { way: Way | null } {
  const stuck = behind(store, verbs, own) ?? notStarted(store, verbs, own);
  const problem =
    store.act?.stage === "doing"
      ? null
      : (notReplaced(store) ??
        failure(store.act) ??
        stuck?.why ??
        leftHeld(store));
  return {
    line: problem ?? serviceLine(store),
    warn: problem !== null,
    way: stuck?.way ?? null,
  };
}

/**
 * The same of the embedding server. One that waits is started by the next client that needs
 * it, so nothing is wrong there. One kept stopped is not, and where the app's CPersona has no
 * command to start it either, the row leads to one that has.
 */
export function embeddingRow(
  embedding: Embedding,
  verbs: Verbs,
  own: Own,
): Line & { way: Way | null } {
  const { held, startable, act } = embedding;
  const stuck =
    held && !(verbs.start && startable)
      ? notStarted(
          { ...embedding, old: false, startable: true },
          { hold: false, start: false },
          own,
        )
      : null;
  const problem =
    act?.stage === "doing"
      ? null
      : (failure(act) ?? stuck?.why ?? leftHeld(embedding));
  return {
    line: problem ?? serviceLine(embedding),
    warn: problem !== null,
    way: stuck?.way ?? null,
  };
}

/** `path` as the screens show it. Windows takes either slash, so one of its paths can be
 *  put together with both, and is shown with its own; elsewhere the other is a letter. */
export const evenPath = (path: string) =>
  /^([a-z]:[/\\]|\\\\)/i.test(path) ? path.replace(/\//g, "\\") : path;

/** `path` with the home folder written as ~, as the prototype shows paths. */
export function shortPath(path: string, home: string): string {
  const even = evenPath(path);
  const base = evenPath(home).replace(/[/\\]+$/, "");
  if (!base || !even.startsWith(base)) return even;
  const rest = even.slice(base.length);
  if (rest === "") return "~";
  return rest[0] === "/" || rest[0] === "\\" ? `~${rest}` : even;
}

/**
 * The stores in the order the list shows them: the one chosen in the setup, which the
 * memory screens show; then those whose service runs, the last started first; then the
 * others, the last used first, and last those no server has opened yet.
 */
export function ordered(stores: Store[]): Store[] {
  const started = (s: Store) => s.started_at ?? 0;
  return [...stores].sort((a, b) => {
    if (a.chosen !== b.chosen) return a.chosen ? -1 : 1;
    if (a.running !== b.running) return a.running ? -1 : 1;
    if (a.running) return started(b) - started(a);
    const ua = a.last_used ?? "";
    const ub = b.last_used ?? "";
    if (ua !== ub) return ua < ub ? 1 : -1;
    return started(b) - started(a);
  });
}

/** The store to show of `stores`, in the list's order: the one at `path` while it is still
 *  listed, else the first. */
export function chosen(stores: Store[], path: string | null): Store | null {
  return stores.find((s) => s.path === path) ?? stores[0] ?? null;
}

/** What the screen has from one look at the services to the next. */
export interface Screen {
  /** Whether the first look is still under way. */
  loading: boolean;
  /** What the last look found, in the list's order; null when it found no list to read,
   *  as always outside the desktop app. */
  data: Stores | null;
  /** The path of the store on screen, picked in the list or shown there first. */
  picked: string | null;
}

/** The screen after a look that found `found`, null when it failed. The store it shows is
 *  kept, also when nobody picked it: the list's order changes as services start and stop,
 *  and the store on screen, whose buttons may be about to be pressed, must not change with
 *  it. */
export function looked(before: Screen, found: Stores | null): Screen {
  if (!found) return { ...before, loading: false, data: null };
  const data = { ...found, stores: ordered(found.stores) };
  const picked = chosen(data.stores, before.picked)?.path ?? before.picked;
  return { loading: false, data, picked };
}
