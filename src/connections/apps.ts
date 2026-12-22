// The AI apps the connections screen lists, and what each row shows in each
// state, as the design prototype draws them.

export type AppId = "code" | "codex" | "desktop" | "cursor" | "agy" | "grok";

export interface AiApp {
  id: AppId;
  name: string;
  /** The description while the app's hooks wait for the user's approval. */
  pend?: string;
}

// The prototype's texts for an app that gets the one MCP line, and for one that gets
// CPersona's plugin with it.
const LINE_ON = "MCPの設定を1行追加済みです。";
const LINE_OFF = "MCPの設定を1行追加します。";
const PLUGIN_ON = "MCPの設定1行とプラグインをインストール済みです。";
const PLUGIN_OFF = "MCPの設定1行とプラグインをインストールします。";

export const APPS: AiApp[] = [
  { id: "code", name: "Claude Code" },
  {
    id: "codex",
    name: "Codex",
    pend: "フックが承認待ちです。Codexで/hooksを開いて承認してください。",
  },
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
  | "unreadable"
  | "other_install"
  | "not_set_up"
  | "store_settings"
  | "busy"
  | "no_command"
  | "no_copy"
  | "changed"
  | "failed"
  | "plugin"
  | "plugin_settings";

/** What the app found for one AI app (the connections_status command). */
export interface AppStatus {
  id: AppId;
  present: boolean;
  ours: boolean;
  other: boolean;
  unreadable: boolean;
  /** Why the MCP line may not be added; null when it may, and when it is there. */
  blocked: Reason | null;
  /**
   * The other app whose settings hold the MCP line and whose servers this app may
   * load too, so that it can use CPersona without a line of its own.
   */
  through: AppId | null;
  /** Null for an app that takes no plugin, and when its settings do not tell. */
  plugin: Plugin | null;
}

/** What an app's settings hold: the app is missing, not connected, waits, is connected. */
type Held = "miss" | "off" | "pending" | "on";

/**
 * A row's state. While busy, `dir` says which way: connecting ("on") or
 * disconnecting ("off"), and `from` what the settings hold until it is done; when that
 * is not said, it is what `dir` leaves. A connected app can be connecting too, for its
 * plugin, and one that is not can be disconnecting.
 */
export type Conn =
  { state: Held } | { state: "busy"; dir: "on" | "off"; from?: Held };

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
  const waits = app.pend && found.plugin === "unapproved";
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
  const held =
    c.state === "busy" ? (c.from ?? (c.dir === "on" ? "off" : "on")) : c.state;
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

/** Connect ("on") or disconnect ("off"). */
export type Way = "on" | "off";

export interface Action {
  label: string;
  id: string;
  /** What the button does: change the row that way, or show the approval steps. */
  does: Way | "help";
  primary?: boolean;
  disabled?: boolean;
}

export interface RowView {
  description: string;
  /** The description is a warning. */
  warn: boolean;
  status: string;
  actions: Action[];
}

/** What a row says beside its state. */
export interface Note {
  blocked: Reason | null;
  /** Why the last change of this row did not happen, and which way it was to go. */
  failed?: Reason;
  asked?: Way;
  through?: AppId | null;
  plugin?: Plugin | null;
}

/** The rows すべての接続を解除 disconnects: each connected one that may be changed. */
export function removable(conns: Conn[], notes: Note[]): AppId[] {
  return APPS.map(({ id }) => id).filter(
    (_, i) =>
      conns[i].state !== "busy" && connected(conns[i]) && !notes[i].blocked,
  );
}

const NOT_CHANGED =
  "設定を変更できませんでした。再試行すると成功する場合があります。";

function why(app: AiApp, reason: Reason, note: Note): string {
  switch (reason) {
    case "missing":
      return "このPCでは検出されませんでした。";
    case "unsupported":
      return "このOSでは接続機能に未対応です。";
    case "unreadable":
      return "設定ファイルを読み取れません。";
    case "other_install":
      return "CPersona+以外で導入されたCPersonaが設定済みです。";
    case "not_set_up":
      return "CPersona+の初回セットアップが完了していません。";
    case "store_settings":
      return "記録先がCPersona+と異なる設定で使用されているため、CPersonaが一方の接続を拒否します。";
    case "no_command":
      return `${app.name}の設定用コマンドが見つかりません。設定は変更されていません。`;
    case "no_copy":
      return "設定ファイルのバックアップを作成できませんでした。設定は変更されていません。";
    case "plugin":
      if (note.asked !== "off")
        return "プラグインをインストールできませんでした。MCPの設定は追加済みです。";
      // The plugin can be gone, and only its marketplace be left.
      return hasPlugin(note)
        ? "プラグインを削除できませんでした。再試行すると成功する場合があります。"
        : NOT_CHANGED;
    case "plugin_settings":
      return "設定ファイル(~/.claude/settings.json)を読み取れないため、変更しませんでした。";
    case "busy":
    case "changed":
    case "failed":
      return NOT_CHANGED;
  }
}

/** Whether CPersona+'s own plugin is there. */
function hasPlugin({ plugin }: Note): boolean {
  return plugin === "installed" || plugin === "unapproved";
}

/** What a row says of what is there, and of what connecting does. */
function holds(connected: boolean, note: Note): string {
  const { plugin } = note;
  const lender = APPS.find((a) => a.id === note.through);
  if (connected) {
    if (plugin === "absent")
      return "MCPの設定1行は追加済みです。プラグインが未インストールです。";
    if (plugin === "other")
      return "別の配布元のCPersonaプラグインがインストール済みです。「プラグイン切り替え」で削除し、CPersona+のプラグインをインストールします。";
    return plugin ? PLUGIN_ON : LINE_ON;
  }
  if (lender)
    return `未接続でも、${lender.name}の設定を読み込んでCPersonaを利用できる場合があります。`;
  if (hasPlugin(note))
    return "MCPの設定はなく、CPersona+のプラグインのみインストール済みです。";
  if (plugin === "other")
    return `${PLUGIN_OFF}別の配布元からインストールされたCPersonaのプラグインは削除されます。`;
  return plugin ? PLUGIN_OFF : LINE_OFF;
}

/** What a row shows. `helpOpen`: the approval steps are shown. */
export function rowView(
  app: AiApp,
  c: Conn,
  helpOpen: boolean,
  note: Note = { blocked: null },
): RowView {
  const { plugin } = note;
  const text =
    c.state === "pending" && app.pend ? app.pend : holds(connected(c), note);
  const connect = (more: Partial<Action>): Action => ({
    label: "接続",
    id: `b-cn-${app.id}`,
    does: "on",
    ...more,
  });
  const disconnect: Action = {
    label: "解除",
    id: `b-dc-${app.id}`,
    does: "off",
    // Any other reason is in the way of adding only.
    ...(note.blocked === "unsupported" && { disabled: true }),
  };
  // What holds now says more than what went wrong before it.
  const reason = note.blocked ?? note.failed;
  // Beside a reason, a row still says which plugin a press of its buttons would remove.
  let removes = "";
  if (plugin === "other" && !note.blocked) removes = text;
  else if (c.state === "off" && note.blocked && hasPlugin(note))
    removes = "CPersona+のプラグインはインストール済みです。";
  const said = {
    description: reason ? why(app, reason, note) + removes : text,
    warn: reason ? !note.blocked || reason === "unreadable" : false,
  };
  switch (c.state) {
    case "miss":
      return {
        description: "このPCでは検出されませんでした。",
        warn: false,
        status: "未検出",
        actions: [connect({ disabled: true })],
      };
    case "off":
      return {
        ...said,
        status: "未接続",
        actions: [
          connect(note.blocked ? { disabled: true } : { primary: true }),
          ...(hasPlugin(note) ? [disconnect] : []),
        ],
      };
    case "busy":
      return {
        description: text,
        warn: false,
        status: "処理中",
        actions: [],
      };
    case "pending":
      return {
        ...said,
        warn: true,
        status: "承認待ち",
        actions: [
          {
            label: helpOpen ? "手順を隠す" : "手順を表示",
            id: "b-help",
            does: "help",
          },
          disconnect,
        ],
      };
    case "on": {
      // Connecting again adds what is missing.
      const add =
        plugin === "absent"
          ? connect({ label: "インストール", id: `b-pl-${app.id}` })
          : plugin === "other"
            ? connect({ label: "プラグイン切り替え", id: `b-pl-${app.id}` })
            : null;
      return {
        ...said,
        status: "接続済み",
        actions: [...(add && !note.blocked ? [add] : []), disconnect],
      };
    }
  }
}
