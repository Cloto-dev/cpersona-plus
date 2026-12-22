// What the process screen shows of each store and of the embedding server, and what
// it can do to them, worked out from what the app's process found.

/** What the app can ask of a service: to stop until its next use, to stop until it
 *  is started, or to start. */
export type Verb = "pause" | "hold" | "start";

/** What the app does to a service, or could not do. */
export interface Act {
  verb: Verb;
  /** "busy": not done, as a service is having vectors made. */
  stage: "doing" | "failed" | "busy";
}

/** Which of the two commands the CPersona the app set up has. */
export interface Verbs {
  hold: boolean;
  start: boolean;
}

/** A store as the app's process lists it. */
export interface Store {
  path: string;
  /** The CPersona version its service runs; known only while it runs. */
  version: string | null;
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
  act: Act | null;
}

/** What the `services` command answers. */
export interface Stores {
  home: string;
  stores: Store[];
  embedding: Embedding;
}

/** A state of a service or a server, as the design prototype names them. */
export type ProcessState = "running" | "stopped" | "paused" | "starting";

export const WORD: Record<ProcessState, string> = {
  running: "実行中",
  stopped: "停止中",
  paused: "一時停止中",
  starting: "起動中",
};
// The service's words swap two of them: "stopped" is the pause, after which the
// service starts again when an AI app uses memory, and "paused" is the held stop,
// which lasts until the service is started.
export const SWORD: Record<ProcessState, string> = {
  ...WORD,
  stopped: "一時停止中",
  paused: "停止中",
};

/**
 * The state of a store's service. One that runs is said to run even when its store is
 * held: an AI app of an older CPersona, which does not know the hold, started it. One
 * that does not run and is not held starts again when an AI app uses the store.
 */
export function serviceState(store: Store): ProcessState {
  if (store.running) return "running";
  if (store.act?.verb === "start" && store.act.stage === "doing")
    return "starting";
  return store.held ? "paused" : "stopped";
}

/** The description of the service's or the embedding server's row: its version, which
 *  is known while it runs. */
export function serviceDescription(of: Store | Embedding): string | null {
  return of.running && of.version ? `バージョン${of.version}` : null;
}

/** What `of` is once the user has pressed a button for `verb`: the app's process does
 *  not say so before it is asked again. */
export function pressed<T extends Store | Embedding>(
  of: T,
  verb: Verb | undefined,
): T {
  return verb ? { ...of, act: { verb, stage: "doing" } } : of;
}

const FAILED: Record<Verb, string> = {
  pause: "一時停止できませんでした。",
  hold: "停止できませんでした。",
  start: "起動できませんでした。",
};

/** The row's line for an act that was not done. */
export function failure(act: Act | null): string | null {
  if (act?.stage === "busy")
    return "ベクトルの埋め込み中は一時停止できません。";
  return act?.stage === "failed" ? FAILED[act.verb] : null;
}

/** A button of a row. `to` is the state it leads to, which its id carries. */
export interface Control {
  verb: Verb;
  label: string;
  to: ProcessState;
  primary?: boolean;
  disabled: boolean;
}

/**
 * The service row's buttons, as the prototype has them for each state. A pause is
 * asked of the service itself; holding and starting take a CPersona that can (`verbs`)
 * and a store it would do it for. While the app is at work on the service, none can be
 * pressed.
 */
export function serviceControls(store: Store, verbs: Verbs): Control[] {
  const working = store.act?.stage === "doing";
  const pause: Control = {
    verb: "pause",
    label: "一時停止",
    to: "stopped",
    disabled: working,
  };
  const hold: Control = {
    verb: "hold",
    label: "停止",
    to: "paused",
    disabled: working || !verbs.hold || !store.holdable,
  };
  const start: Control = {
    verb: "start",
    label: "起動",
    to: "running",
    primary: true,
    disabled: working || !verbs.start || !store.startable,
  };
  switch (serviceState(store)) {
    case "running":
      return [pause, hold];
    case "paused":
      return [start];
    case "starting":
      return [];
    case "stopped":
      return [start, hold];
  }
}

/** `path` with the home folder written as ~, as the prototype shows paths. */
export function shortPath(path: string, home: string): string {
  const base = home.replace(/[/\\]+$/, "");
  if (!base || !path.startsWith(base)) return path;
  const rest = path.slice(base.length);
  if (rest === "") return "~";
  return rest[0] === "/" || rest[0] === "\\" ? `~${rest}` : path;
}

/**
 * The stores in the order the list shows them: those whose service runs first,
 * the last started first (the app's memory screens read the last one found); then
 * the others, the last used first, and last those no server has opened yet.
 */
export function ordered(stores: Store[]): Store[] {
  const started = (s: Store) => s.started_at ?? 0;
  return [...stores].sort((a, b) => {
    if (a.running !== b.running) return a.running ? -1 : 1;
    if (a.running) return started(b) - started(a);
    const ua = a.last_used ?? "";
    const ub = b.last_used ?? "";
    if (ua !== ub) return ua < ub ? 1 : -1;
    return started(b) - started(a);
  });
}

/** The store to show: the one chosen while it is still listed, else the first. */
export function chosen(stores: Store[], path: string | null): Store | null {
  return stores.find((s) => s.path === path) ?? stores[0] ?? null;
}
