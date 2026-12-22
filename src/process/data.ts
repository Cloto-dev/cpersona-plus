// What the process screen shows of each store, worked out from what the app's
// process found: the stores whose service runs and the stores an AI app's MCP
// settings name, and whether each one's service runs.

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
}

/** What the `services` command answers. */
export interface Stores {
  home: string;
  stores: Store[];
  /** The path of the store the memory screens read now; none when no service runs. */
  reading: string | null;
  /** How many memories that store holds, when that was asked for and could be read. */
  memories: number | null;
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
 * The state of a store's service. A service that does not run is one that starts
 * again when an AI app uses the store: every store listed without a running service
 * is one an AI app's settings name, and CPersona has no way yet to keep it stopped,
 * nor a sign of one starting.
 */
export function serviceState(store: Store): ProcessState {
  return store.running ? "running" : "stopped";
}

/** The service row's description: its version, which is known while it runs. */
export function serviceDescription(store: Store): string | null {
  return store.running && store.version ? `バージョン${store.version}` : null;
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
