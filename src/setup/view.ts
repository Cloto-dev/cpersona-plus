// What the setup's screens say of each state, in the design prototype's words where it
// has them.
import {
  APPS,
  type AppId,
  hasPlugin,
  holds,
  LINE_ON,
  PLUGIN_ON,
  STORE_SETTINGS,
  STORE_SETTINGS_LAST,
} from "../connections/apps";
import { parseStored, ymd } from "../format";
import { SWORD, shortPath } from "../process/data";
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

const mb = (bytes: number) => Math.floor(bytes / 1e6);

/** An amount in words, as far as it is known. */
function amount({ done, total, unit }: Amount): string {
  if (unit === "packages") return `${done}/${total}個`;
  return total === null ? `${mb(done)} MB` : `${mb(done)} / ${mb(total)} MB`;
}

const nameOf = (app: AppId) => APPS.find((a) => a.id === app)?.name ?? app;

/** The model's name as the screens write it. */
const modelName = (model?: string | null) =>
  !model || model === "bge-m3-int8" ? "bge-m3 (int8)" : model;

/** Why something could not be done. */
const REASONS: Record<string, string> = {
  installer_missing:
    "このCPersona+にはPythonのインストールに必要なuvが同梱されていません。",
  busy: "別のセットアップが実行中のため開始できません。",
  network: "ネットワークの問題によりダウンロードできませんでした。",
  hash_mismatch:
    "ダウンロードしたファイルのSHA-256が正しい値と一致しませんでした。",
  disk_full: "ディスクの空き容量が不足しています。",
  permission: "ファイルまたはフォルダーへのアクセスが許可されていません。",
  does_not_start: "インストールしたCPersonaが起動しません。",
  newer_installed:
    "CPersona+の対応バージョンより新しいCPersonaがインストール済みです。",
};

/** Why an AI app could not be connected, or cannot be: the words of the screen that
 *  connects the apps. */
const APP_REASONS: Record<string, string> = {
  missing: "このPCでは検出されませんでした。",
  unsupported: "このOSでは接続機能に非対応です。",
  unreadable: "設定ファイルを読み取れません。",
  other_install: "CPersona+以外でインストールされたCPersonaが設定済みです。",
  store_settings: `${STORE_SETTINGS}最初の手順に戻り、別の記録先を選択すると接続できます。`,
  store_settings_last: `${STORE_SETTINGS_LAST}最初の手順に戻り、別の記録先を選択すると接続できます。`,
  newer:
    "CPersona+付属のものより新しいバージョンのCPersonaが記録先を使用しているため、接続できません。",
  no_command: "設定用コマンドが見つかりません。設定は変更されていません。",
  no_copy:
    "設定ファイルのバックアップを作成できませんでした。設定は変更されていません。",
  failed: "設定を変更できませんでした。再試行すると成功する場合があります。",
};

/** What is left to do in the AI apps that were connected; null when there is nothing. */
function leftText({ still }: Run): string | null {
  const text = ({ app, left }: Run["still"][number]) => {
    const pend = APPS.find((a) => a.id === app)?.pend;
    return left === "unapproved" && pend
      ? pend
      : "プラグインをインストールできませんでした。MCPの設定は追加済みです。";
  };
  return still.length
    ? still.map((s) => `${nameOf(s.app)}: ${text(s)}`).join(" ")
    : null;
}

export function problemText({ reason, app }: Problem): string {
  if (app)
    return `${nameOf(app)}: ${APP_REASONS[reason] ?? APP_REASONS.failed}`;
  return REASONS[reason] ?? "処理が完了しませんでした。";
}

const UNAVAILABLE = "非対応";

/** The status of a row for the model the setup gets none of. Not that it is not supported:
 *  that reads as if the computer were not. */
const NOT_PART = "対象外";

/** What is said where the setup gets no model: the installed CPersona or this build
 *  cannot fetch it, or nothing would use it. The store it is about, new or not, is then
 *  searched by words alone, unless it is set from elsewhere, or is not known. */
export function noModel(store: Setup["store"]): string {
  // This CPersona can use the model, and it is this store that is set otherwise.
  if (typeof store !== "string" && store.search === "others" && store.embeds)
    return "選択中の記録先の検索方法は、別のAIアプリまたは動作中のサービスの設定に従います。そのため、このセットアップでは埋め込みモデルをダウンロードしません。";
  const about =
    typeof store === "string" || store.search === "others" || !store.exists
      ? "新規の記録先"
      : "選択中の既存の記録先";
  return `現在のCPersonaでは、初回セットアップで埋め込みモデルをインストールできません。${about}の記憶はキーワード検索のみです。`;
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
        ? [
            "未ダウンロード",
            "記憶の検索はキーワード検索のみとなります。埋め込みモデルは、後から「設定」画面でダウンロードできます。",
          ]
        : [NOT_PART, noModel(store)];
    case "check":
      return [NOT_PART];
    case "apps":
      return [UNAVAILABLE, "このCPersona+にはAIアプリ接続機能がありません。"];
    case "service":
      if (why === "held")
        return [
          SWORD.paused,
          "この記録先のサービスは停止されているため、起動していません。左メニューの「プロセス」画面で起動できます。",
        ];
      return why === "no_app"
        ? [
            "未起動",
            "接続したAIアプリが記憶を使用するときに、サービスが自動で起動します。",
          ]
        : // A service that starts at its next use is what the app calls waiting.
          [
            SWORD.stopped,
            "AIアプリが次に記憶を使用するときに自動で起動します。",
          ];
    default:
      return [UNAVAILABLE];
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
      return "埋め込みモデル(bge-m3 int8)";
    case "check":
      return "検証(SHA-256)";
    case "apps":
      return "AIアプリとの接続";
    case "service":
      return "サービスの起動";
  }
}

const RUNNING: Record<RowId, string> = {
  python: "処理中",
  cpersona: "処理中",
  model: "処理中",
  check: "検証中",
  apps: "処理中",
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
      return view(id === "model" && run.offer ? "許可待ち" : "未実行");
    case "run": {
      const a = row.amount;
      if (!a) return view(RUNNING[id]);
      return view(amount(a), { bar: a.total ? a.done / a.total : null });
    }
    case "done": {
      const left = id === "apps" ? leftText(run) : null;
      return view(
        id === "check" ? "一致" : id === "service" ? SWORD.running : "完了",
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
      return view("失敗", {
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

const NOW: Record<RowId, string> = {
  python: "Pythonを準備中",
  cpersona: "CPersonaをインストール中",
  model: "埋め込みモデルをダウンロード中",
  check: "ダウンロードしたモデルを検証中",
  apps: "AIアプリの設定にCPersonaを追加中",
  service: "サービスを起動中",
};

/** The heading of the step that runs, and the line under it. `apps` is what was found before
 *  the run. */
export function runHead(
  run: Run,
  apps: Setup["apps"] = "asking",
): { title: string; lead: string } {
  if (run.plan.update) {
    if (finished(run))
      return {
        title: "アップデート完了",
        lead: "CPersona+で接続したAIアプリを再起動すると、新しいバージョンのCPersonaが使用されます。",
      };
    if (failed(run)) return { title: "アップデート失敗", lead: "" };
    return { title: "アップデート中", lead: "" };
  }
  const again = "この画面を閉じても、次回CPersona+を開いたときに再開できます。";
  if (finished(run)) {
    const { service } = run.rows;
    // Another install can have the service run, or start it, without an app of ours.
    const none =
      !run.connected.length && Array.isArray(apps) && !apps.some((a) => a.ours);
    const unconnected =
      none || (service.at === "absent" && service.why === "no_app");
    return {
      title: "セットアップ完了",
      lead: unconnected
        ? "左メニューの「接続」画面でAIアプリを接続すると、CPersonaを使用できます。"
        : "接続したAIアプリを再起動すると、CPersonaを使用できます。",
    };
  }
  if (failed(run)) return { title: "セットアップ失敗", lead: again };
  return {
    title: "セットアップ中",
    lead: run.offer
      ? again
      : "完了まで数分かかります。この画面を閉じてもセットアップは継続されます。",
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
  if (!id) return quiet("セットアップが完了しました");
  if (failed(run)) return quiet("セットアップに失敗しました");
  if (run.offer) return quiet("埋め込みモデルのダウンロード許可を待機中");
  const row = run.rows[id];
  if (id === "check") return { text: NOW[id], meta: "SHA-256", violet: true };
  if (id === "apps" && run.app)
    return { text: NOW[id], meta: nameOf(run.app), violet: false };
  return {
    text: NOW[id],
    meta: row.at === "run" && row.amount ? amount(row.amount) : "",
    violet: false,
  };
}

/** The model's size, as far as the command tells it. */
const sizeOf = (model: ModelAnswer) =>
  model.offer?.total ? `約${mb(model.offer.total)}MB` : null;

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
  /** There is no CPersona to ask yet, so whether it can fetch the model is not known: it
   *  is asked, and the user before a download, once it is installed. */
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
  if (model === "failed" || model.state === "not_set_up")
    return { state: "later" };
  if (!answersForModel(model)) return { state: "absent" };
  const home = homeOf(store);
  const dir = model.dir ? shortPath(model.dir, home) : "";
  const name: [string, string] = ["モデル", modelName(model.model)];
  if (!fetchable(model)) return { state: "ready", rows: [name], dir };
  // Nothing is agreed to that is not shown: without the size or the host, the
  // command's own sentence says what it fetches, and without that the question waits.
  const size = sizeOf(model);
  const host = model.offer?.host;
  const said = size && host ? "" : (model.offer?.statement ?? "");
  if (!said && !(size && host)) return { state: "later" };
  const rows = [name];
  if (size) rows.push(["サイズ", size]);
  if (host)
    rows.push(["ダウンロード元", `${host}(ダウンロード後にSHA-256で検証)`]);
  return { state: "offer", rows, dir, said };
}

/** What the user is asked to agree to when the run reaches the model. */
export function offerText(model: ModelAnswer, store: Setup["store"]): string {
  const size = sizeOf(model);
  const host = model.offer?.host;
  const what =
    size && host
      ? `${host}から${size}をダウンロードします。`
      : (model.offer?.statement ?? "埋め込みモデルをダウンロードします。");
  return model.dir
    ? `${what}保存先は${shortPath(model.dir, homeOf(store))}です。`
    : what;
}

/** What the setup is named where it is offered, and over its steps. */
export const setupName = (state: Setup) =>
  updates(state) ? "アップデート" : "セットアップ";

/** What the first step is named: a choice only where there is one. */
export const storeTitle = (state: Setup) =>
  storeChoice(state) ? "記録先の選択" : "記録先";

/** What is said under the store that is chosen where another one is there: that the AI apps
 *  on another one do not share memories with it. A new store has that said also when no such
 *  app is known; for the one that is there it is then empty. */
export function notShared(choice: StoreChoice, apart: AppId[]): string {
  const names = APPS.filter((a) => apart.includes(a.id));
  const list = names.map((a) => a.name).join("、");
  if (list)
    return `${list}は引き続き別の記録先を使用し、設定は変更されません。選択した記録先とは記憶が共有されません。`;
  return choice === "new"
    ? "別の記録先を使用するAIアプリは設定が変更されず、引き続きその記録先を使用します。選択した記録先とは記憶が共有されません。"
    : "";
}

/** What the setup's steps are named, and the line under each in the list of them. */
export function steps(state: Setup): { label: string; sub: string }[] {
  const { store, model } = state;
  const known = typeof model === "string" ? null : model;
  const none = modelStep(state).state === "absent";
  // Where there is nothing to choose, a new store is made.
  const choice =
    storeChoice(state) ?? (typeof store === "string" ? null : "new");
  return [
    { label: storeTitle(state), sub: choice ? STORES[choice] : "" },
    {
      label: "埋め込みモデル",
      sub: none
        ? "今回は対象外"
        : ((known && sizeOf(known)) ?? "bge-m3 (int8)"),
    },
    { label: "AIアプリとの接続", sub: "AIアプリを選択" },
    {
      label: "インストール",
      sub: none ? "Python・CPersona" : "Python・CPersona・モデル",
    },
  ];
}

/** The two stores to choose between. */
export const STORES: Record<StoreChoice, string> = {
  existing: "既存の記録先を使用",
  new: "新規作成",
};

/** The day a store was last used, for the sentence that says so. */
export function lastUsed(at: string | null): string {
  const day = parseStored(at);
  return day ? `最終使用日は${ymd(day)}です。` : "";
}

/** What an AI app's row says at its step. */
export function appNote(app: AppRow): string {
  if (connectable(app))
    return holds(false, { blocked: null, plugin: app.plugin });
  if (!app.present) return APP_REASONS.missing;
  if (app.ours) return hasPlugin(app) ? PLUGIN_ON : LINE_ON;
  if (app.other) return APP_REASONS.other_install;
  if (app.unreadable) return APP_REASONS.unreadable;
  return APP_REASONS[app.blocked ?? ""] ?? APP_REASONS.failed;
}
