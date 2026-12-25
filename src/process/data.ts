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

// The word for each. Two read the other way round than they are named: "stopped" waits for
// the next use, which starts it, whether it was paused or went without use for a while, and
// "paused" is the held stop, which lasts until the service is started. The embedding server
// takes the same words, not the prototype's 停止中: it is for the next client that needs it
// to start it, so it only ever waits. No other row says 待機中 of something else.
export const SWORD: Record<ProcessState, string> = {
  running: "実行中",
  stopped: "待機中",
  paused: "停止中",
  starting: "起動中",
};

/** The word instead of 待機中 for one that no AI app starts at its next use. */
export const UNSTARTED = "未起動";

/** The word for the state of a store's service. */
export function serviceWord(store: Store): string {
  const state = serviceState(store);
  return state === "stopped" && store.old ? UNSTARTED : SWORD[state];
}

/**
 * The state of a store's service, or of the embedding server. One that runs is said to
 * run even when its store is held: an AI app of an older CPersona, which does not know the
 * hold, started it. One that does not run and is not held starts again when it is next
 * used; the embedding server cannot be held.
 */
export function serviceState(of: Store | Embedding): ProcessState {
  if (of.running) return "running";
  if (of.act?.verb === "start" && of.act.stage === "doing") return "starting";
  return "held" in of && of.held ? "paused" : "stopped";
}

/** The description of the service's or the embedding server's row: its version, which
 *  is known while it runs. */
export function serviceDescription(of: Store | Embedding): string | null {
  return of.running && of.version ? `バージョン${of.version}` : null;
}

/** Whether a service runs although its store is kept stopped: an AI app of a CPersona that
 *  does not know the hold started it. The apps of one that does are still refused it. While
 *  the app is at work on the service the two can differ only for a moment. */
function runsWhileHeld(store: Store): boolean {
  return store.running && store.held && store.act?.stage !== "doing";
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

/** The row's line for an act that was not done. It says what came of the last try, not
 *  what holds now, as it stays until the next one. */
export function failure(act: Act | null): string | null {
  if (act?.stage === "busy")
    return "記憶の埋め込みを計算中のため、CEmbeddingを一時停止できませんでした。";
  return act?.stage === "failed" ? FAILED[act.verb] : null;
}

/** The row's line for a hold that is left while the service runs, and how to lift it where
 *  that can be done. */
export function leftHeld(store: Store, verbs: Verbs): string | null {
  if (!runsWhileHeld(store)) return null;
  const left =
    "「停止」が解除されておらず、サービスは実行中ですが、記憶を使用できないAIアプリがあります。";
  return verbs.start
    ? `${left}「起動」ボタンを押すと停止が解除されます。`
    : left;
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
 * pressed. A service that runs while its store is held has the held store's button to start
 * it, which lifts the hold, in the place of the pause, which would not.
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
    // One that could not be started again from here is not offered to be stopped.
    disabled:
      working ||
      !verbs.hold ||
      !store.holdable ||
      !(store.running || store.startable),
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
      return runsWhileHeld(store) && verbs.start
        ? [start, hold]
        : [pause, hold];
    case "paused":
      return [start];
    case "starting":
      return [];
    case "stopped":
      return [start, hold];
  }
}

/** How the app's own CPersona stands, which is what starts and stops the services: whether
 *  the setup has something to do for it, whether that is because it does not start, and
 *  whether it is older than the one this app comes with. */
export interface Own {
  needed: boolean;
  damaged: boolean;
  outdated: boolean;
}

/** Why the service of `store`, which does not run, is not started by itself, or cannot be
 *  from here, as far as that is known, and what helps: the setup, putting the CPersona this
 *  app comes with in the place of the older one, or the connections. The start button shows
 *  and cannot be pressed where that is why. One whose CPersona was not asked yet says
 *  nothing here. */
export function notStarted(
  store: Store,
  verbs: Verbs,
  own: Own,
): { why: string; way: "setup" | "update" | "connections" | null } | null {
  const start = serviceControls(store, verbs).find((c) => c.verb === "start");
  if (!start || store.act?.stage === "doing") return null;
  if (start.disabled && !verbs.start && own.outdated && store.startable)
    return {
      why: "インストール済みのCPersonaが古いため、CPersona+からサービスを起動・停止できません。アップデートすると起動・停止できます。",
      way: "update",
    };
  if (store.old && !store.held && !(start.disabled && own.needed))
    return {
      why: "この記録先を使用するAIアプリのCPersonaが2.7より前でサービス非対応のため、自動では起動しません。CPersonaを2.7以降にアップデートするか、「接続」画面でCPersona+付属のCPersonaに切り替えると、サービスを使用できます。",
      way: "connections",
    };
  if (!start.disabled) return null;
  if (!verbs.start && !own.outdated) {
    if (!own.needed) return null;
    const why = own.damaged
      ? "CPersona+でインストールされたCPersonaが正常に起動しないため、サービスを起動できません。セットアップで修復できます。"
      : "CPersona+のセットアップが完了していないため、サービスを起動できません。先にセットアップが必要です。";
    return { why, way: "setup" };
  }
  // CPersona starts a store with the settings its last service had, and has none noted of it.
  const last = store.last_used
    ? "この記録先が前回どの設定で使われたか確認できないため、サービスを起動できません。"
    : "";
  return {
    why: `${last}この記録先を使用するAIアプリが次に記憶を使用すると、サービスは自動で起動します。`,
    way: null,
  };
}

/** What the row of a store says whose service runs an older CPersona than the app has, and
 *  what replaces it: a start with the one the app set up, that one replaced or set up first,
 *  or, where its settings are not known, the end of the AI apps that use the older one. */
export function behind(
  store: Store,
  verbs: Verbs,
  own: Own,
): { why: string; way: "renew" | "update" | "setup" | null } | null {
  if (!store.running || !store.behind || store.act?.stage === "doing")
    return null;
  if (own.outdated || (verbs.start && store.startable))
    return {
      why: "実行中のサービスのCPersonaが付属のものより古いため、一部の機能を使用できない場合があります。「アップデート」を押すと、サービスが新しいCPersonaに切り替えられます。",
      way: own.outdated ? "update" : "renew",
    };
  if (own.needed)
    return {
      why: "実行中のサービスのCPersonaが古く、付属のものが未インストールのため、一部の機能を使用できない場合があります。セットアップを完了すると切り替えられます。",
      way: "setup",
    };
  return {
    why: "サービスの自動切り替えができませんでした。古いCPersonaを使用しているAIアプリを終了し、しばらくしてからCPersona+を開き直すと切り替えられます。",
    way: null,
  };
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
