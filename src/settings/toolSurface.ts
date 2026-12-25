// The list of tools a store shows AI apps, as `/api/v1/tool-surface` answers it, and what
// a change to the short one would leave behind: AI apps' instructions that call a tool by
// a name the short list does not show.
import type { ApiError } from "../api";
import { APPS, type AppId } from "../connections/apps";
import { decidedBy } from "./Row";

export type ToolChoice = "default" | "full";

export interface ToolSurface {
  /** The list an AI app that connects next is shown: the short one is "default". */
  surface: ToolChoice;
  /** What decided it, first asked first. */
  decided_by: "connection" | "server" | "store_choice" | "store_age";
  /** The store's own choice, whether or not it is what decided. */
  store_choice: ToolChoice | null;
}

const LISTS = ["default", "full"];
const DECIDERS = ["connection", "server", "store_choice", "store_age"];

/** Reads the answer; null when it is not one this app knows, about which nothing true
 *  could be said. */
export function readToolSurface(answer: unknown): ToolSurface | null {
  const a = answer as Partial<ToolSurface> | null;
  if (typeof a !== "object" || a === null) return null;
  const known =
    LISTS.includes(a.surface as string) &&
    DECIDERS.includes(a.decided_by as string) &&
    (a.store_choice === null || LISTS.includes(a.store_choice as string));
  return known ? (a as ToolSurface) : null;
}

/** The list the switch turns to. */
export const otherList = (s: ToolSurface): ToolChoice =>
  s.surface === "default" ? "full" : "default";

/** Whether the store has a say: neither the connection's setting nor the server's
 *  decided. */
export const storeDecides = (s: ToolSurface) =>
  s.decided_by === "store_choice" || s.decided_by === "store_age";

/** What an AI app's own instructions hold of the names the short list leaves out (the
 *  tool_surface_instructions command). */
export type Instructions = { id: AppId } & (
  | { state: "absent" | "unreadable" | "nothing" }
  | { state: "named"; names: string[] }
);

/** What the check answered, or why it did not. */
export type Checked = { apps: Instructions[] } | { failed: ApiError };

/** What a check has to say. */
export interface Said {
  title: string;
  /** Something could not be looked at, so what it holds is not known. */
  warn: boolean;
  /** The apps to name, each with the names found or null when it could not be read. */
  apps: { name: string; names: string[] | null }[];
  /** Why nothing was looked at. */
  reason: string | null;
  /** Which files were not looked at. */
  about: string | null;
}

/** What to say of a check; null when every app was looked at and nothing was found. The
 *  words claim only that a name is there: `recall`, for one, is an English word too, and
 *  only the user knows which of the two the file means. */
export function saidOf(checked: Checked): Said | null {
  if ("failed" in checked)
    return {
      title: "指示ファイルを確認できませんでした",
      warn: true,
      apps: [],
      about: null,
      reason:
        checked.failed.kind === "unreachable"
          ? "CPersonaサービスに接続できません。"
          : `エラー内容: ${checked.failed.message}`,
    };
  const name = (id: AppId) => APPS.find((app) => app.id === id)?.name ?? id;
  const apps: Said["apps"] = [];
  for (const app of checked.apps) {
    if (app.state === "named")
      apps.push({ name: name(app.id), names: app.names });
    if (app.state === "unreadable")
      apps.push({ name: name(app.id), names: null });
  }
  if (!apps.length) return null;
  const named = apps.some((app) => app.names);
  return {
    title: named
      ? "指示ファイルに、短い一覧にないツール名と同じ語が見つかりました"
      : "一部の指示ファイルの読み取りに失敗しました",
    warn: !named,
    apps,
    reason: null,
    about: "プロジェクト別の指示ファイルは確認していません。",
  };
}

/** Why the switch cannot be used. */
export const DECIDED = decidedBy("CPERSONA_TOOL_SURFACE");

/** The row's one line, null where there is nothing to say; `details` where what the check
 *  found can be shown beside it. That comes first, as an AI app fails at names in use. */
export function toolLine(
  s: ToolSurface,
  found: Said | null,
  /** The list was changed here just now. */
  changed: boolean,
): { line: string | null; warn: boolean; details: boolean } {
  const say = (line: string | null, details = false) => ({
    line,
    warn: details,
    details,
  });
  if (s.surface === "default" && found)
    return say(
      found.apps.some((app) => app.names)
        ? "AIアプリの指示ファイルに短い一覧にないツール名があります"
        : found.title,
      true,
    );
  if (!storeDecides(s)) return say(DECIDED);
  return say(changed ? "AIアプリの次のセッションから反映されます" : null);
}

/** Whether a change can end on the short list from another one: the short list itself, or
 *  no choice of the store's own, after which the store's age decides. */
export const canShorten = (s: ToolSurface, choice: ToolChoice | null) =>
  s.surface !== "default" && choice !== "full";

/** A change the user picked that waits for the check of the AI apps' instructions. */
export interface Pick {
  /** The user sends the change, whatever the check found or has yet to find. */
  goOn: () => void;
  /** The user takes the pick back, or left it. */
  goBack: () => void;
}

/** Begins the check a change to the short list waits for. The pick is open until it is
 *  sent or taken back, and only an open one does anything: an answer that arrives after
 *  that neither shows nor sends, and nothing is sent twice. When there is nothing to say
 *  the change goes on by itself. */
export function pickShort(step: {
  /** Answers why it failed instead of rejecting. */
  check: () => Promise<Checked>;
  show: (checked: Checked) => void;
  /** The pick is no longer open. */
  close: () => void;
  send: () => void;
}): Pick {
  let open = true;
  const end = () => {
    const was = open;
    open = false;
    if (was) step.close();
    return was;
  };
  const goOn = () => {
    if (end()) step.send();
  };
  step.check().then((checked) => {
    if (!open) return;
    step.show(checked);
    if (!saidOf(checked)) goOn();
  });
  return { goOn, goBack: end };
}
