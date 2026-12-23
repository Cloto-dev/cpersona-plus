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
export const LINE_ON = "MCPの設定を1行追加済みです。";
const LINE_OFF = "MCPの設定を1行追加します。";
export const PLUGIN_ON = "MCPの設定1行とプラグインをインストール済みです。";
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
  /** CPersona+'s own CPersona is set up and does not start. */
  | "damaged";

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
}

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
   * approval steps, or have another store chosen. */
  does: Exclude<Way, "switch"> | "plan" | "help" | "store";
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
  /** Connecting would begin a store although one that was used is there. */
  newStore?: boolean;
  /** An entry of another install is there. */
  other?: boolean;
  switchBlocked?: Reason | null;
  undo?: AppStatus["undo"];
  /** What a switch would do, for the user to agree to; "asking" until it is known. */
  plan?: Plan | "asking";
}

/** A row while CPersona+'s own CPersona does not start: nothing is offered that would have an
 * AI app start it. */
export function stalled(c: Conn, note: Note): Note {
  const free = c.state === "off" && !note.blocked;
  return {
    ...note,
    ...(free && { blocked: "damaged" as const }),
    ...(note.switchBlocked === null && { switchBlocked: "damaged" as const }),
  };
}

/** Whether a row offers to switch the entry of another install, in the way of the MCP line
 * or beside it: the app said that nothing is in the way of that. */
function switchable(note: Note): boolean {
  const there = note.blocked ? note.blocked === "other_install" : note.other;
  return !!there && note.switchBlocked === null;
}

const STARTS: Record<Plan["starts"], string> = {
  uvx: "uvxで起動",
  pipx: "pipxで起動",
  uv: "uvで起動",
  command: "cpersonaコマンドで起動",
  python: "Pythonで起動",
  checkout: "ソースコードから起動",
};

/** What a plan says, as labelled lines; `id` where the value is an identifier. */
export function planLines(
  plan: Plan,
): { label: string; value: string; id?: boolean }[] {
  return [
    { label: "設定名", value: plan.entry, id: true },
    {
      label: "現在のCPersona",
      value: `${plan.from}(${STARTS[plan.starts]})`,
    },
    { label: "切り替え後のCPersona", value: `${plan.to}(CPersona+付属)` },
    { label: "記録先", value: plan.store, id: true },
    plan.keeps.length
      ? { label: "そのまま残る設定", value: plan.keeps.join("、"), id: true }
      : { label: "そのまま残る設定", value: "なし" },
  ];
}

/** What a plan says of the AI apps that stay on another install; null when there is none. */
export function othersText(plan: Plan): string | null {
  const names = APPS.filter((a) => plan.others.includes(a.id));
  return names.length
    ? `同じ記録先を使用する別の設定(${names.map((a) => a.name).join("、")})は、切り替え後も現在のCPersonaを起動します。CPersonaのバージョンが異なると記録先を正しく読み取れない場合があるため、あわせて切り替えることを推奨します。`
    : null;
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

const NO_WAY_BACK =
  "切り替え後に設定ファイルが変更されたため、元の設定には戻せません。";

/** Why the chosen store is in the way of connecting: what uses it now, or used it last, gives
 *  it settings an entry does not carry. */
export const STORE_SETTINGS =
  "別のAIアプリまたは動作中のサービスが追加設定(埋め込みの設定など)を付けて同じ記録先を使用しているため、接続できません。設定が一致しない接続はCPersonaに拒否されます。";
export const STORE_SETTINGS_LAST =
  "この記録先は前回、追加設定(埋め込みの設定など)付きで使用されました。設定が一致しない接続はCPersonaに拒否される場合があるため、接続できません。";

function why(app: AiApp, reason: Reason, note: Note): string {
  switch (reason) {
    case "missing":
      return "このPCでは検出されませんでした。";
    case "unsupported":
      return "このOSでは接続機能に非対応です。";
    case "unreadable":
      return "設定ファイルを読み取れません。";
    case "other_install":
      return "CPersona+以外でインストールされたCPersonaが設定済みです。";
    case "not_set_up":
      return "CPersona+の初回セットアップが完了していません。";
    case "store_settings":
      return `${STORE_SETTINGS}「記録先を変更」で別の記録先を選択すると接続できます。`;
    case "store_settings_last":
      return `${STORE_SETTINGS_LAST}「記録先を変更」で別の記録先を選択すると接続できます。`;
    case "remote":
      return "ネットワーク上のCPersonaに接続する設定のため、切り替えの対象外です。";
    case "not_told":
      return "この設定や同じ記録先を使用する別の設定に、記録先・起動方法・設定内容を確認できないものがあるため切り替えの対象外です。";
    case "newer":
      return "CPersona+付属のものより新しいバージョンのCPersonaが記録先を使用しているため、接続できません。";
    case "damaged":
      return "CPersona+でインストールしたCPersonaが正常に起動しません。左メニューの「セットアップ」で修復できます。";
    case "unversioned":
      return "設定されているCPersonaのバージョンを確認できないため、切り替えられません。";
    case "folder_only":
      return "特定のフォルダーでのみ有効な設定のため、切り替えの対象外です。";
    case "turned_off":
      return "この設定は無効化されているため、切り替えの対象外です。有効にすると再度確認できます。";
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
    case "changed":
      return note.asked === "undo" ? NO_WAY_BACK : NOT_CHANGED;
    case "busy":
    case "failed":
      return NOT_CHANGED;
  }
}

/** Whether CPersona+'s own plugin is there. */
export function hasPlugin({ plugin }: Pick<Note, "plugin">): boolean {
  return plugin === "installed" || plugin === "unapproved";
}

/** What a connected row says of a plugin that is not CPersona+'s own, by the plugin. */
const LACKS: Partial<Record<Plugin, string>> = {
  absent: "プラグインが未インストールです。",
  other:
    "別の配布元のCPersonaプラグインがインストール済みです。「プラグイン切り替え」で削除し、CPersona+のプラグインをインストールします。",
};

/** What a row says of what is there, and of what connecting does. */
export function holds(connected: boolean, note: Note): string {
  const { plugin } = note;
  const lender = APPS.find((a) => a.id === note.through);
  if (connected) {
    const lacks = plugin && LACKS[plugin];
    if (lacks)
      return (
        (plugin === "absent" ? "MCPの設定1行は追加済みです。" : "") + lacks
      );
    return plugin ? PLUGIN_ON : LINE_ON;
  }
  if (lender)
    return `未接続でも、${lender.name}の設定を読み込んでCPersonaを使用できる場合があります。`;
  if (hasPlugin(note))
    return "MCPの設定はなく、CPersona+のプラグインのみインストール済みです。";
  if (plugin === "other")
    return `${PLUGIN_OFF}別の配布元からインストールされたCPersonaのプラグインは削除されます。`;
  return plugin ? PLUGIN_OFF : LINE_OFF;
}

/** What connecting comes to when the store used until now is one an entry cannot open. */
const NEW_STORE =
  "既存の記録先は追加の設定を付けて使用されていたため、接続すると新規の記録先が使用されます。既存の記録先は削除されません。";

/** Why the entry of another install cannot be switched to the app's own CPersona, where
 * that is not what the row says already. */
function whyNoSwitch(app: AiApp, note: Note): string {
  const reason = note.switchBlocked;
  if (!reason || reason === "other_install") return "";
  if (reason === "store_settings")
    return "同じ記録先が別の設定でも使用されているため切り替えられません。切り替えるとCPersonaが一方の接続を拒否します。";
  if (reason === "store_settings_last")
    return "この記録先は前回、別の設定で使用されました。切り替えると、CPersonaが接続を拒否する場合があるため、切り替えできません。";
  if (reason === "newer")
    return "CPersona+に付属するものより新しいCPersonaがこの記録先を使用しているため、切り替えられません。";
  return why(app, reason, note);
}

const SWITCHED = "CPersona+に付属するCPersonaに切り替え済みです。";

const PLUGIN_ENDS_UNDO =
  "インストールすると「元に戻す」は使用できなくなります。";

/** What a row says of an entry of another install that is there beside ours. */
const restText = (app: AiApp, note: Note) =>
  note.other
    ? `CPersona+以外でインストールされたCPersonaの設定も残っています。${whyNoSwitch(app, note)}`
    : "";

/** What a connected row says: of its MCP line and plugin, once the line was switched also
 * whether that can be undone, and of an entry of another install that is still there. */
function onText(app: AiApp, note: Note): string {
  const line = {
    ready: `${SWITCHED}「元に戻す」で前のCPersonaに戻せます。前のバージョンによっては記録先を正しく読み取れない場合があります。`,
    changed: SWITCHED + NO_WAY_BACK,
  };
  const lacks = (note.plugin && LACKS[note.plugin]) ?? "";
  // Installing the plugin takes the way back away.
  const ends = note.undo === "ready" && lacks ? PLUGIN_ENDS_UNDO : "";
  return (
    (note.undo ? line[note.undo] + lacks + ends : holds(true, note)) +
    restText(app, note)
  );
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
    c.state === "pending" && app.pend
      ? app.pend + restText(app, note)
      : connected(c)
        ? onText(app, note)
        : holds(false, note) + (note.newStore ? NEW_STORE : "");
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
  const offers = switchable(note);
  const plan: Action = {
    label: "切り替え",
    id: `b-sw-${app.id}`,
    does: "plan",
    primary: true,
  };
  // What holds now says more than what went wrong before it, except where a switch is
  // offered: that one can be tried again.
  const reason = (offers ? note.failed : null) ?? note.blocked ?? note.failed;
  // Beside a reason, a row still says which plugin a press of its buttons would remove.
  let removes = "";
  if (plugin === "other" && !note.blocked)
    removes = connected(c) ? (LACKS.other ?? "") : text;
  else if (c.state === "off" && note.blocked && hasPlugin(note))
    removes = "CPersona+のプラグインはインストール済みです。";
  const switching = offers
    ? "CPersona+に付属するCPersonaに切り替えられます。"
    : whyNoSwitch(app, note);
  const said = {
    description: reason
      ? why(app, reason, note) +
        (reason === "other_install" ? switching : "") +
        removes
      : text,
    warn: reason ? reason !== note.blocked || reason === "unreadable" : false,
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
        status: note.plan === "asking" ? "確認中" : "未接続",
        // Once it is known what a switch does, the buttons are below that.
        actions: note.plan
          ? []
          : [
              offers
                ? plan
                : connect(
                    note.blocked ? { disabled: true } : { primary: true },
                  ),
              ...(note.blocked === "store_settings" ||
              note.blocked === "store_settings_last"
                ? [
                    {
                      label: "記録先を変更",
                      id: `b-st-${app.id}`,
                      does: "store" as const,
                    },
                  ]
                : []),
              ...(hasPlugin(note) ? [disconnect] : []),
            ],
      };
    case "busy": {
      // What the state it is leaving says.
      const leaving = connected(c)
        ? note.undo || c.dir === "undo"
          ? SWITCHED
          : holds(true, note)
        : note.blocked || c.dir === "switch"
          ? why(app, note.blocked ?? "other_install", note)
          : text;
      return {
        description: leaving,
        warn: false,
        status: "処理中",
        actions: [],
      };
    }
    case "pending":
      return {
        ...said,
        warn: true,
        status: note.plan === "asking" ? "確認中" : "承認待ち",
        actions: note.plan
          ? []
          : [
              {
                label: helpOpen ? "手順を非表示" : "手順を表示",
                id: "b-help",
                does: "help",
              },
              ...(offers ? [plan] : []),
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
        status: note.plan === "asking" ? "確認中" : "接続済み",
        actions: note.plan
          ? []
          : [
              ...(offers ? [plan] : []),
              ...(note.undo === "ready" && !note.blocked
                ? [
                    {
                      label: "元に戻す",
                      id: `b-un-${app.id}`,
                      does: "undo" as const,
                    },
                  ]
                : []),
              ...(add && !note.blocked ? [add] : []),
              disconnect,
            ],
      };
    }
  }
}
