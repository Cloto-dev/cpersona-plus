// The AI apps the connections screen lists, and what each row shows in each state: one
// line, the button wanted most, the others, and what a press asks the user to agree to.
import type { Target } from "../api";
import { evenPath } from "../process/data";
import { WORDS } from "../remotes/words";
import { W } from "../words";

const SAYS = W.connections;

export type AppId = "code" | "codex" | "desktop" | "cursor" | "agy" | "grok";

export interface AiApp {
  id: AppId;
  name: string;
  /** The app runs a plugin's hooks only once the user approved them. */
  approves?: true;
}

export const APPS: AiApp[] = [
  { id: "code", name: "Claude Code" },
  { id: "codex", name: "Codex", approves: true },
  { id: "desktop", name: "Claude Desktop" },
  { id: "cursor", name: "Cursor" },
  { id: "agy", name: "Antigravity" },
  { id: "grok", name: "Grok Build" },
];

/**
 * CPersona's plugin in an app: not installed, the plugin of the same name from another
 * marketplace, installed with its hooks waiting for the user's approval, or installed.
 */
export type Plugin = "absent" | "other" | "unapproved" | "installed";

/** Why connecting is not offered, or why a change did not happen, as the app says. */
export type Reason =
  | "missing"
  | "unsupported"
  | "not_opened"
  | "unreadable"
  | "other_install"
  | "not_set_up"
  | "store_settings"
  | "store_settings_last"
  | "busy"
  | "no_command"
  | "no_copy"
  | "changed"
  | "failed"
  | "plugin"
  | "plugin_settings"
  | "remote"
  | "not_told"
  | "newer"
  | "unversioned"
  | "folder_only"
  | "turned_off"
  /** No server is registered by the id to connect to. */
  | "unknown_remote"
  /** The CPersona that is set up is of a version that cannot reach a registered server. */
  | "no_relay"
  /** CPersona+'s entry that was there is gone: the app's own command took it out and did not
   * add the new one, and it could not be put back. The newest copy of the settings has it. */
  | "entry_lost"
  /** CPersona+'s own CPersona is set up and does not start. */
  | "damaged"
  /** The user is not signed in to the server. */
  | "sign_in"
  /** The sign-in to the server is in this app alone, where no AI app reaches it. */
  | "session_only"
  /** The server the app is connected to is registered no more. */
  | "gone"
  /** Another install is in the way of a server, and not of this computer's CPersona, which
   * it can be switched to. */
  | "switch_first";

/** What switching an entry of another install to the app's own CPersona does, as the
 * app works it out. It names the settings the entry keeps and holds no value. */
export interface Plan {
  /** The entry's name, which stays. */
  entry: string;
  starts: "uvx" | "pipx" | "uv" | "command" | "python" | "checkout";
  /** The CPersona version it starts now, and after the switch. */
  from: string;
  to: string;
  /** The store it opens, which stays. */
  store: string;
  keeps: string[];
  /** The AI apps in whose settings another entry goes on having another install open that
   * store. */
  others: AppId[];
}

/** What a row showed when one of its buttons was pressed. */
export interface Seen {
  plugin?: Plugin | null;
  plan?: Plan;
  /** The CPersona the user chose for the app. Without it a connected app stays where it is,
   * and another is connected to this computer's. */
  to?: Target;
}

/** The CPersona an app uses: by CPersona+'s entry this computer's, or the registered server of
 * this id, which can have been removed since; by another install's entry one on this computer,
 * or a server. Of that one only the scheme, the host and the port are told, and null where
 * the entry does not name it. */
export type Uses =
  | Target
  | { kind: "other_local" }
  | { kind: "other_remote"; origin: string | null };

/** What the app found for one AI app (the connections_status command). */
export interface AppStatus {
  id: AppId;
  present: boolean;
  ours: boolean;
  other: boolean;
  unreadable: boolean;
  /** Why the MCP line may not be added; null when it may, and when it is there. */
  blocked: Reason | null;
  /** Where an entry of another install is there (`other`), in the way of the MCP line or
   * beside it: why that entry may not be switched to the app's own CPersona; null when it
   * may. */
  switch_blocked: Reason | null;
  /** The MCP line is one that was switched, and whether it can be put back: not once
   * the settings file was changed after the switch. */
  undo: "ready" | "changed" | null;
  /** Connecting would have the AI app begin a new store, although one that was used with
   * settings the line does not give is there. */
  new_store: boolean;
  /**
   * The other app whose settings hold the MCP line and whose servers this app may
   * load too, so that it can use CPersona without a line of its own.
   */
  through: AppId | null;
  /** Null for an app that takes no plugin, and when its settings do not tell. */
  plugin: Plugin | null;
  /** The CPersona of another install the app starts on this computer: "old" when its
   * settings name a version without the local service the screens read from. */
  local: "old" | "other" | null;
  /** The app reaches a CPersona on a server: its settings say so ("set"), or it only once
   * used a connector named so, which may be gone ("seen"). */
  remote: "set" | "seen" | null;
  /** Null when its settings tell of no CPersona. */
  uses: Uses | null;
  /** Why the app may not be connected to this computer's CPersona: as `blocked`, but told
   * also where it is connected to a server. */
  local_blocked: Reason | null;
  /** Why the app may not be connected to a registered server, whichever it is. */
  remote_blocked: Reason | null;
  /** Connecting to a server would leave out settings the MCP line has now, which stay in the
   * backup of the file alone. */
  drops_settings: boolean;
}

/** What an app's settings hold: the app is missing, not connected, waits, is connected. */
export type Held = "miss" | "off" | "pending" | "on";

/**
 * A row's state. While busy, `dir` says which way, and `from` what the settings held when
 * the change began; when that is not said, it is what `dir` leaves. A connected app can be
 * connecting too, for its plugin, or switching one more entry, and one that is not can be
 * disconnecting.
 */
export type Conn = { state: Held } | { state: "busy"; dir: Way; from?: Held };

/**
 * The state a row starts in, from what was found. An app whose hooks need the
 * user's approval is waiting for it until the approval has been read back, so
 * an entry of ours there is "pending", never "on". An entry from another
 * install of CPersona is not ours: that row reads as not connected, and says why
 * it cannot be (`Note`).
 */
export function stateOf(
  app: AiApp,
  found: AppStatus | undefined,
): { state: Held } {
  if (!found?.present) return { state: "miss" };
  if (!found.ours) return { state: "off" };
  const waits = app.approves && found.plugin === "unapproved";
  return { state: waits ? "pending" : "on" };
}

/** Each listed app's state, in the order of APPS. */
export function connsOf(found: AppStatus[]): { state: Held }[] {
  return APPS.map((app) =>
    stateOf(
      app,
      found.find((f) => f.id === app.id),
    ),
  );
}

/** Connected: on or waiting for approval, also while that is being changed. */
export function connected(c: Conn): boolean {
  const leaves = { on: "off", switch: "off", off: "on", undo: "on" };
  const held = c.state === "busy" ? (c.from ?? leaves[c.dir]) : c.state;
  return held === "on" || held === "pending";
}

export type Filter = "all" | "on" | "off";

/** The side list's counts. "all" includes the apps not found. */
export function counts(conns: Conn[]): Record<Filter, number> {
  const on = conns.filter(connected).length;
  return { all: conns.length, on, off: conns.length - on };
}

/** Whether a row is listed under a filter. */
export function listed(c: Conn, filter: string): boolean {
  return filter === "all" || (filter === "on") === connected(c);
}

/** Connect ("on") or disconnect ("off"); have the entry of another install start the
 * app's own CPersona ("switch"), or put that entry back ("undo"). */
export type Way = "on" | "off" | "switch" | "undo";

export interface Action {
  label: string;
  id: string;
  /** What the button does: change the row that way, ask what a switch would do, show the
   * approval steps, have another store chosen, open the setup, or show a server. */
  does: Exclude<Way, "switch"> | "plan" | "help" | "store" | "setup" | "server";
  /** The CPersona the app is to use then, where the user has more than one to choose from;
   * for "server" the one to show. */
  to?: Target;
  primary?: boolean;
  disabled?: boolean;
  /** What the user agrees to first, a paragraph each, and the label of the button that
   * does; not there when a press acts at once. */
  asks?: { said: string[]; ok: string };
}

export interface RowView {
  /** The state, or in its place what is wrong. */
  line: string;
  /** The line says what is wrong. */
  warn: boolean;
  /** The button wanted most. */
  main: Action | null;
  more: Action[];
}

/** What a row's line and buttons rest on beside its state. */
export interface Note {
  blocked: Reason | null;
  /** Why the last change of this row did not happen, and which way it was to go. */
  failed?: Reason;
  asked?: Way;
  through?: AppId | null;
  plugin?: Plugin | null;
  /** Connecting would begin a store although one that was used is there. */
  newStore?: boolean;
  /** An entry of another install is there. */
  other?: boolean;
  switchBlocked?: Reason | null;
  undo?: AppStatus["undo"];
  uses?: Uses | null;
  localBlocked?: Reason | null;
  remoteBlocked?: Reason | null;
  dropsSettings?: boolean;
  /** Why the app gets no memory from the registered server it is connected to. */
  server?: Reason | null;
  /** The app is connected to a registered server that only a later version of CPersona+ can
   * show. */
  unread?: boolean;
  /** What a switch would do, for the user to agree to; "asking" until it is known. */
  plan?: Plan | "asking";
}

/** The CPersona that is chosen in a row, where the user has more than one: this computer's,
 * or that of a registered server. */
export interface Aim {
  to: Target;
  /** What the user knows it by. */
  name: string;
  /** The one the app is connected to, where that is another. */
  from?: string;
  /** Why an AI app gets no memory from it now, whatever its settings say. */
  unfit?: Reason;
}

/** A row while CPersona+'s own CPersona does not start: nothing is offered that would have an
 * AI app start it. */
export function stalled(c: Conn, note: Note): Note {
  const free = c.state === "off" && !note.blocked;
  const damaged = "damaged" as const;
  return {
    ...note,
    ...(free && { blocked: damaged }),
    ...(note.switchBlocked === null && { switchBlocked: damaged }),
    ...(note.localBlocked === null && { localBlocked: damaged }),
    ...(note.remoteBlocked === null && { remoteBlocked: damaged }),
  };
}

/** What a row rests on with `aim` chosen in it: what is in the way is then that of the place
 * the app would be connected to. */
function aimed(note: Note, here: boolean, aim: Aim): Note {
  const { to, from, unfit } = aim;
  if (here && from === undefined) return note;
  // What is wrong with the place it leaves is in the way of nothing.
  const at = { ...note, server: null };
  if (to.kind === "local")
    return here ? { ...at, blocked: note.localBlocked ?? null } : at;
  const first = !here && switchable(note);
  return {
    ...at,
    blocked: first ? "switch_first" : (note.remoteBlocked ?? unfit ?? null),
    // The store on this computer is not opened.
    newStore: false,
  };
}

/** Whether a row offers to switch the entry of another install, in the way of the MCP line
 * or beside it: the app said that nothing is in the way of that. */
function switchable(note: Note): boolean {
  const there = note.blocked ? note.blocked === "other_install" : note.other;
  return !!there && note.switchBlocked === null;
}

/** What a plan says, as labelled lines; `id` where the value is an identifier. */
export function planLines(
  plan: Plan,
): { label: string; value: string; id?: boolean }[] {
  const says = SAYS.plan;
  return [
    { label: says.entry, value: plan.entry, id: true },
    { label: says.current, value: says.currentIs(plan.from, plan.starts) },
    { label: says.after, value: says.afterIs(plan.to) },
    { label: says.store, value: evenPath(plan.store), id: true },
    plan.keeps.length
      ? { label: says.keeps, value: says.names(plan.keeps), id: true }
      : { label: says.keeps, value: says.keepsNone },
  ];
}

/** What a plan says of the AI apps that stay on another install; null when there is none. */
export function othersText(plan: Plan): string | null {
  const names = APPS.filter((a) => plan.others.includes(a.id));
  return names.length ? SAYS.plan.others(names.map((a) => a.name)) : null;
}

/** The rows すべての接続を解除 disconnects: each connected one that may be changed. */
export function removable(conns: Conn[], notes: Note[]): AppId[] {
  return APPS.map(({ id }) => id).filter(
    (_, i) =>
      conns[i].state !== "busy" && connected(conns[i]) && !notes[i].blocked,
  );
}

/** What a row says for each reason; one that is not here is a plain failure. */
const REASONS: Partial<Record<Reason, string>> = {
  ...SAYS.reasons,
  ...WORDS.apps.reasons,
};

/** The same where a switch is what cannot be made, for the reasons connecting has too. */
const NO_SWITCH: typeof REASONS = SAYS.noSwitch;

/** Why a row cannot be changed, or was not, and which way that was to go. */
interface Problem {
  reason: Reason;
  way?: Way;
}

/** What is in the way in a row, or went wrong in it; null when nothing did. */
function problemOf(note: Note): Problem | null {
  const { blocked, failed } = note;
  // What holds now says more than what went wrong before it, except where a switch is
  // offered: that one can be tried again.
  if (failed && (!blocked || switchable(note)))
    return { reason: failed, way: note.asked };
  // Of another install's entry that cannot be switched, that says more than that it is there.
  if (blocked === "other_install")
    return { reason: note.switchBlocked ?? blocked, way: "switch" };
  const reason = blocked ?? note.server;
  return reason ? { reason } : null;
}

function why({ reason, way }: Problem, note: Note, here: boolean): string {
  if (reason === "plugin") {
    if (way !== "off") return SAYS.notInstalled;
    // The plugin can be gone, and only its marketplace be left.
    return hasPlugin(note) ? SAYS.notRemoved : SAYS.notChanged;
  }
  if (reason === "changed" && way === "undo") return SAYS.notUndone;
  // The row is connected already, and only the plugin was to be added.
  if (reason === "not_set_up" && here && way === "on")
    return SAYS.installNeedsSetup;
  const said = way === "switch" ? NO_SWITCH[reason] : undefined;
  return said ?? REASONS[reason] ?? SAYS.notChanged;
}

/** Whether CPersona+'s own plugin is there. */
export function hasPlugin({ plugin }: Pick<Note, "plugin">): boolean {
  return plugin === "installed" || plugin === "unapproved";
}

/** What a row's line says, and whether that is something wrong. `from`: another place than
 * the one the app is connected to, which is this, is chosen. */
function lineOf(
  c: Conn,
  note: Note,
  from?: string,
): Pick<RowView, "line" | "warn"> {
  const says = SAYS.line;
  const here = connected(c);
  const wrong = (line: string) => ({ line, warn: true });
  const rest = (text?: string | false) => ({
    line: text ? says.also(here, text) : says.state(here),
    warn: false,
  });
  const problem = problemOf(note);
  if (problem) {
    const text = why(problem, note, here);
    // Another install in use, or a CPersona on a server, is a way to have it, not a fault.
    const fine = ["other_install", "remote"].includes(problem.reason);
    return fine ? rest(text) : wrong(text);
  }
  if (from !== undefined) return rest(WORDS.apps.now(from));
  if (c.state === "pending") return wrong(says.needsApproval);
  if (here) {
    if (note.plugin === "absent") return wrong(says.noPlugin);
    if (note.plugin === "other") return wrong(says.otherPlugin);
    return rest(
      note.unread ? WORDS.apps.needsNewer : note.other && says.otherToo,
    );
  }
  const lender = APPS.find((a) => a.id === note.through);
  if (lender) return rest(says.through(lender.name));
  return rest(hasPlugin(note) && says.onlyPlugin);
}

/** What a press of a button that changes the row asks the user to agree to first: what the
 * change takes away or cannot keep. */
function asks(c: Conn, note: Note, does: "on" | "undo" | "off"): string[] {
  // Of an entry the app added itself, connecting again makes the same one.
  if (does === "off")
    return note.undo === "ready" ? [SAYS.asks.disconnectEndsUndo] : [];
  if (does === "undo") return [SAYS.asks.undo];
  const said: string[] = [];
  if (!connected(c) && note.newStore) said.push(SAYS.asks.beginsStore);
  if (note.plugin === "other") said.push(SAYS.asks.replacesPlugin);
  if (note.undo === "ready") said.push(SAYS.asks.installEndsUndo);
  return said;
}

/** What the user agrees to before a connected app is given another CPersona. */
function moveAsks(app: AiApp, note: Note, from: string, to: string): string[] {
  const said = [WORDS.apps.moves(from, to)];
  if (note.newStore) said.push(SAYS.asks.beginsStore);
  if (note.dropsSettings) said.push(WORDS.apps.drops);
  if (note.plugin === "other") said.push(SAYS.asks.replacesPlugin);
  if (note.undo === "ready") said.push(WORDS.apps.endsUndo);
  return [...said, WORDS.apps.restart(app.name)];
}

/** The button that does away with what the row's line says is in the way, where one does. */
function remedy(app: AiApp, note: Note, aim?: Aim): Action | null {
  const reason = problemOf(note)?.reason;
  if ((reason === "sign_in" || reason === "session_only") && aim)
    return {
      label: WORDS.apps.openServer,
      id: `b-sv-${app.id}`,
      does: "server",
      to: aim.to,
    };
  if (reason === "not_set_up" || reason === "damaged")
    return {
      label: SAYS.buttons.openSetup,
      id: `b-su-${app.id}`,
      does: "setup",
    };
  // Another store is one for connecting; an entry that is switched keeps its own.
  if (
    note.blocked === "store_settings" ||
    note.blocked === "store_settings_last"
  )
    return {
      label: SAYS.buttons.changeStore,
      id: `b-st-${app.id}`,
      does: "store",
    };
  return null;
}

/** What a row shows. `aim` is the place that is chosen in it, where there is one to choose. */
export function rowView(
  app: AiApp,
  c: Conn,
  found: Note = { blocked: null },
  aim?: Aim,
): RowView {
  const only = (line: string) => ({ line, warn: false, main: null, more: [] });
  if (c.state === "miss") return only(SAYS.line.missing);
  if (c.state === "busy") return only(SAYS.line.busy);
  if (found.plan === "asking") return only(SAYS.line.checking);

  const { buttons, agree } = SAYS;
  const here = connected(c);
  const note = aim ? aimed(found, here, aim) : found;
  const { plugin, blocked } = note;
  // The app is to go from one place to another, and until then nothing else is offered but
  // what ends the connection.
  const from = here ? aim?.from : undefined;
  const stays = from === undefined;
  const change = (
    does: "on" | "undo" | "off",
    label: string,
    id: string,
    ok: string,
  ): Action => {
    const said = asks(c, note, does);
    return {
      label,
      id: `b-${id}-${app.id}`,
      does,
      ...(said.length && { asks: { said, ok } }),
    };
  };
  const offers = stays && switchable(note);
  const connect = !here &&
    !blocked && {
      ...change("on", buttons.connect, "cn", agree.connect),
      ...(aim && { to: aim.to }),
      primary: true,
    };
  const move: Action | false = !stays &&
    !blocked &&
    !!aim && {
      label: WORDS.apps.move,
      id: `b-mv-${app.id}`,
      does: "on",
      to: aim.to,
      primary: true,
      asks: {
        said: moveAsks(app, note, from, aim.name),
        ok: WORDS.apps.moveAgree,
      },
    };
  const plan: Action | false = offers && {
    label: buttons.switch,
    id: `b-sw-${app.id}`,
    does: "plan",
    primary: true,
  };
  // Connecting again adds the plugin that is missing.
  const add =
    here &&
    stays &&
    !blocked &&
    (plugin === "absent"
      ? change("on", buttons.install, "pl", agree.install)
      : plugin === "other" &&
        change("on", buttons.switchPlugin, "pl", agree.switch));
  const undo =
    here &&
    stays &&
    !blocked &&
    note.undo === "ready" &&
    change("undo", buttons.undo, "un", agree.undo);
  const disconnect: Action | false = (here || hasPlugin(note)) && {
    ...change("off", buttons.disconnect, "dc", agree.disconnect),
    // Any other reason is in the way of adding only.
    ...(blocked === "unsupported" && { disabled: true }),
  };
  const help: Action | false = c.state === "pending" && {
    label: buttons.howToApprove,
    id: "b-help",
    does: "help",
  };
  // Where connecting or a switch is offered, what was in its way is gone.
  const main =
    move ||
    (!connect && !offers && remedy(app, note, aim)) ||
    help ||
    add ||
    connect ||
    plan ||
    disconnect ||
    null;
  const more = [help, plan, add, undo, disconnect].filter(
    (a): a is Action => !!a && a !== main,
  );
  return { ...lineOf(c, note, from), main, more };
}
