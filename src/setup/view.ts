// What the setup's screens say of each state.
import { APPS, type AppId, hasPlugin } from "../connections/apps";
import { parseStored, ymd } from "../format";
import { SWORD, shortPath } from "../process/data";
import { W } from "../words";
import type { AppRow, ModelAnswer } from "./commands";
import { answersForModel, fetchable } from "./controller";
import {
  type Amount,
  connectable,
  currentRow,
  failed,
  finished,
  type Problem,
  type RowId,
  type Run,
  type Setup,
  type StoreChoice,
  storeChoice,
  updates,
} from "./machine";

const { apps: APP, model: MODEL, run: RUN, store: STORE } = W.setup;

const mb = (bytes: number) => Math.floor(bytes / 1e6);

/** An amount in words, as far as it is known. */
function amount({ done, total, unit }: Amount): string {
  if (unit === "packages") return RUN.packages(done, total);
  return total === null ? `${mb(done)} MB` : `${mb(done)} / ${mb(total)} MB`;
}

const nameOf = (app: AppId) => APPS.find((a) => a.id === app)?.name ?? app;

/** The model's name as the screens write it. */
const modelName = (model?: string | null) =>
  !model || model === "bge-m3-int8" ? "bge-m3 (int8)" : model;

/** Why something could not be done. The app's process can name a reason that has no words. */
const REASONS: Record<string, string> = RUN.reasons;

/** Why an AI app could not be connected, or cannot be. */
const APP_REASONS: Record<string, string> = APP.reasons;

/** What is left to do in the AI apps that were connected, a line for each; null when there
 *  is nothing. */
function leftText({ still }: Run): string | null {
  const text = ({ app, left }: Run["still"][number]) =>
    left === "unapproved" ? APP.approve(nameOf(app)) : APP.noPlugin;
  return still.length
    ? still.map((s) => W.setup.ofApp(nameOf(s.app), text(s))).join("\n")
    : null;
}

export function problemText({ reason, app }: Problem): string {
  if (app)
    return W.setup.ofApp(
      nameOf(app),
      APP_REASONS[reason] ?? APP.reasons.failed,
    );
  return REASONS[reason] ?? RUN.unknownReason;
}

/** The status of a row for the model the setup gets none of. Not that it is not supported:
 *  that reads as if the computer were not. */
const NOT_PART = RUN.status.leftOut;

/** What is said where the setup gets no model: the installed CPersona or this build
 *  cannot fetch it, or nothing would use it. */
export function noModel(store: Setup["store"]): string {
  // This CPersona can use the model, and it is this store that is set otherwise.
  if (typeof store !== "string" && store.search === "others" && store.embeds)
    return MODEL.setElsewhere;
  // One set from elsewhere is searched as it is set, and of one that is not known nothing
  // can be said.
  const known =
    typeof store !== "string" && store.exists && store.search !== "others";
  return known ? MODEL.words : MODEL.wordsInNew;
}

/** What a row says that this build or the installed CPersona cannot do: its status, and
 *  the line under it. */
function absent(
  id: RowId,
  store: Setup["store"],
  why: string | undefined,
  declined: boolean,
): [string, string?] {
  switch (id) {
    case "model":
      return declined
        ? [RUN.status.notDownloaded, RUN.notes.declined]
        : [NOT_PART, noModel(store)];
    case "check":
      return [NOT_PART];
    case "apps":
      return [RUN.status.notSupported, RUN.notes.noApps];
    case "service":
      if (why === "held") return [SWORD.paused, RUN.notes.held];
      return why === "no_app"
        ? [RUN.status.notStarted, RUN.notes.startsOnceConnected]
        : // A service that starts at its next use is what the app calls waiting.
          [SWORD.stopped, RUN.notes.startsOnUse];
    default:
      return [RUN.status.notSupported];
  }
}

export interface RowView {
  label: string;
  status: string;
  /** The status is an end that was reached. */
  ok: boolean;
  /** How full the bar is, from 0 to 1; null when there is none to draw. */
  bar: number | null;
  note: { text: string; warn: boolean } | null;
}

function label(id: RowId, versions: Setup["versions"]): string {
  switch (id) {
    case "python": {
      const minor = versions?.python.split(".").slice(0, 2).join(".");
      return minor ? `Python ${minor}` : "Python";
    }
    case "cpersona":
      return versions ? `CPersona ${versions.cpersona}` : "CPersona";
    case "model":
      return RUN.rows.model;
    case "check":
      return RUN.rows.check;
    case "apps":
      return APP.title;
    case "service":
      return RUN.rows.service;
  }
}

const RUNNING: Record<RowId, string> = {
  python: RUN.status.working,
  cpersona: RUN.status.working,
  model: RUN.status.working,
  check: RUN.status.verifying,
  apps: RUN.status.working,
  service: SWORD.starting,
};

export function rowView(
  id: RowId,
  run: Run,
  { versions, store }: Pick<Setup, "versions" | "store">,
): RowView {
  const row = run.rows[id];
  const view = (status: string, more: Partial<RowView> = {}): RowView => ({
    label: label(id, versions),
    status,
    ok: false,
    bar: null,
    note: null,
    ...more,
  });
  switch (row.at) {
    case "wait":
      return view(
        id === "model" && run.offer ? RUN.status.asks : RUN.status.waiting,
      );
    case "run": {
      const a = row.amount;
      if (!a) return view(RUNNING[id]);
      return view(amount(a), { bar: a.total ? a.done / a.total : null });
    }
    case "done": {
      const left = id === "apps" ? leftText(run) : null;
      return view(
        id === "check"
          ? RUN.status.matches
          : id === "service"
            ? SWORD.running
            : RUN.status.done,
        { ok: true, note: left ? { text: left, warn: true } : null },
      );
    }
    case "absent": {
      const [status, text] = absent(
        id,
        store,
        row.why,
        run.plan.declined === true,
      );
      return view(status, { note: text ? { text, warn: false } : null });
    }
    case "failed":
      return view(RUN.status.failed, {
        note: { text: problemText(row.problem), warn: true },
      });
  }
}

/** The rows the table has: the AI apps' only when some are to be connected, and of an update
 *  only what it does. */
export const rowsOf = (run: Run): RowId[] =>
  (["python", "cpersona", "model", "check", "apps", "service"] as const).filter(
    (id) =>
      (id !== "apps" || run.plan.apps.length > 0 || run.connected.length > 0) &&
      !(run.plan.update && (id === "model" || id === "check")),
  );

/** The heading of the step that runs, and the line under it. `apps` is what was found before
 *  the run. */
export function runHead(
  run: Run,
  apps: Setup["apps"] = "asking",
): { title: string; lead: string } {
  if (run.plan.update) {
    if (finished(run))
      return {
        title: RUN.updated,
        lead: RUN.updatedLead,
      };
    if (failed(run)) return { title: RUN.updateFailed, lead: "" };
    return { title: RUN.updating, lead: "" };
  }
  if (finished(run)) {
    const { service } = run.rows;
    // Another install can have the service run, or start it, without an app of ours.
    const none =
      !run.connected.length && Array.isArray(apps) && !apps.some((a) => a.ours);
    const unconnected =
      none || (service.at === "absent" && service.why === "no_app");
    return {
      title: RUN.done,
      lead: unconnected ? RUN.connectLead : RUN.restartLead,
    };
  }
  if (failed(run)) return { title: RUN.failed, lead: RUN.laterLead };
  return {
    title: RUN.going,
    lead: run.offer ? RUN.laterLead : RUN.goingLead,
  };
}

/** The line under the table: what is done now, and how much of it. */
export function statusLine(run: Run): {
  text: string;
  meta: string;
  violet: boolean;
} {
  const quiet = (text: string) => ({ text, meta: "", violet: false });
  const id = currentRow(run);
  if (run.plan.update && (!id || failed(run))) return quiet(runHead(run).title);
  if (!id) return quiet(RUN.allDone);
  if (failed(run)) return quiet(RUN.stopped);
  if (run.offer) return quiet(RUN.asks);
  const row = run.rows[id];
  if (id === "check")
    return { text: RUN.now[id], meta: "SHA-256", violet: true };
  if (id === "apps" && run.app)
    return { text: RUN.now[id], meta: nameOf(run.app), violet: false };
  return {
    text: RUN.now[id],
    meta: row.at === "run" && row.amount ? amount(row.amount) : "",
    violet: false,
  };
}

/** The model's size in MB, as far as the command tells it. */
const sizeOf = (model: ModelAnswer) =>
  model.offer?.total ? mb(model.offer.total) : null;

const homeOf = (store: Setup["store"]) =>
  typeof store === "string" ? "" : store.home;

/** What the step for the model shows. */
export type ModelStep =
  /** It is being asked for. */
  | { state: "asking" }
  /** The setup gets none (`noModel`). */
  | { state: "absent" }
  /** It is on this computer. */
  | { state: "ready"; rows: [string, string][]; dir: string }
  /** What a download fetches. */
  | { state: "offer"; rows: [string, string][]; dir: string; said: string }
  /** There is no CPersona to ask yet, or one from before the command for the model: the one
   *  the run installs is asked, and the user before a download. */
  | { state: "later" };

/** The store the setup goes on with, as far as it is known: nothing is of another one while
 *  the choice of it is being kept. */
export const goesOnWith = ({ store, keeping }: Setup): Setup["store"] =>
  typeof store !== "string" && keeping && keeping !== store.path
    ? "asking"
    : store;

export function modelStep(state: Setup): ModelStep {
  const { model } = state;
  // Where neither the app's settings nor others have the model used, no choice of a store
  // changes that, and nothing else is said while one is being kept.
  if (
    typeof state.store !== "string" &&
    !state.store.embeds &&
    state.store.search !== "vectors"
  )
    return { state: "absent" };
  const store = goesOnWith(state);
  if (store === "asking") return { state: "asking" };
  if (store !== "failed" && store.search !== "vectors")
    return { state: "absent" };
  if (model === "asking") return { state: "asking" };
  if (model === "missing") return { state: "absent" };
  // An installed CPersona without the command is an older one, which the run replaces.
  if (model === "failed" || !answersForModel(model)) return { state: "later" };
  const home = homeOf(store);
  const dir = model.dir ? shortPath(model.dir, home) : "";
  const name: [string, string] = [MODEL.facts.model, modelName(model.model)];
  if (!fetchable(model)) return { state: "ready", rows: [name], dir };
  // Nothing is agreed to that is not shown: without the size or the host, the
  // command's own sentence says what it fetches, and without that the question waits.
  const size = sizeOf(model);
  const host = model.offer?.host;
  const known = size !== null && host;
  const said = known ? "" : (model.offer?.statement ?? "");
  if (!said && !known) return { state: "later" };
  const rows = [name];
  if (size !== null) rows.push([MODEL.facts.size, MODEL.size(size)]);
  if (host) rows.push([MODEL.facts.from, MODEL.host(host)]);
  return { state: "offer", rows, dir, said };
}

/** What the user is asked to agree to when the run reaches the model. */
export function offerText(model: ModelAnswer, store: Setup["store"]): string {
  const size = sizeOf(model);
  const host = model.offer?.host;
  const what =
    size !== null && host
      ? MODEL.downloads(host, size)
      : (model.offer?.statement ?? MODEL.downloadsModel);
  return model.dir
    ? MODEL.savedTo(what, shortPath(model.dir, homeOf(store)))
    : what;
}

/** What the setup is named where it is offered, and over its steps. */
export const setupName = (state: Setup) =>
  updates(state) ? W.setup.update : W.setup.name;

/** What the first step is named: a choice only where there is one. */
export const storeTitle = (state: Setup) =>
  storeChoice(state) ? STORE.choose : STORE.title;

/** What is said under the store that is chosen where another one is there: that the AI apps
 *  on another one do not share memories with it. A new store has that said also when no such
 *  app is known; for the one that is there it is then empty. */
export function notShared(choice: StoreChoice, apart: AppId[]): string {
  const names = APPS.filter((a) => apart.includes(a.id));
  if (!names.length && choice !== "new") return "";
  return STORE.notShared(names.map((a) => a.name));
}

/** What the setup's steps are named, and the line under each in the list of them. */
export function steps(state: Setup): { label: string; sub: string }[] {
  const { store, model } = state;
  const size = typeof model === "string" ? null : sizeOf(model);
  const none = modelStep(state).state === "absent";
  // Where there is nothing to choose, a new store is made.
  const choice =
    storeChoice(state) ?? (typeof store === "string" ? null : "new");
  return [
    { label: storeTitle(state), sub: choice ? STORE.options[choice] : "" },
    {
      label: MODEL.title,
      sub: none ? NOT_PART : size !== null ? MODEL.size(size) : modelName(),
    },
    { label: APP.title, sub: APP.choose },
    {
      label: W.setup.install.title,
      sub: none ? W.setup.install.parts : W.setup.install.partsAndModel,
    },
  ];
}

/** The day a store was last used, in words; empty where it is not known. */
export function lastUsed(at: string | null): string {
  const day = parseStored(at);
  return day ? STORE.lastUsed(ymd(day)) : "";
}

/** What connecting an AI app adds to it, and what it removes. */
function adds({ plugin }: AppRow): string {
  if (!plugin) return APP.addsLine;
  if (hasPlugin({ plugin })) return APP.pluginAlone;
  return plugin === "other" ? APP.replaces : APP.addsBoth;
}

/** What an AI app's row says at its step. */
export function appNote(app: AppRow): string {
  if (connectable(app)) return adds(app);
  if (!app.present) return APP.reasons.missing;
  if (app.ours) return hasPlugin(app) ? APP.hasBoth : APP.hasLine;
  if (app.other) return APP.reasons.other_install;
  if (app.unreadable) return APP.reasons.unreadable;
  return APP_REASONS[app.blocked ?? ""] ?? APP.reasons.failed;
}
