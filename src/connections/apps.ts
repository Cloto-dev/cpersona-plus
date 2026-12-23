// The AI apps the connections screen lists, and what each row shows in each
// state, as the design prototype draws them.

export type AppId = "code" | "codex" | "desktop" | "cursor" | "agy" | "grok";

export interface AiApp {
  id: AppId;
  name: string;
  /** The description once connected. */
  on: string;
  /** The description while not connected. */
  off: string;
  /** The description while the app's hooks wait for the user's approval. */
  pend?: string;
  /** The app asks the user to approve the plugin's hooks before they run. */
  hook?: boolean;
}

// Every app gets the one MCP line and nothing else, so each has the prototype's
// texts for that. No plugin is installed, so no app has hooks to approve (`hook`)
// and the approval steps do not show.
const LINE_ON = "MCPの設定を1行追加済みです。";
const LINE_OFF = "MCPの設定を1行追加します。";

export const APPS: AiApp[] = [
  { id: "code", name: "Claude Code", on: LINE_ON, off: LINE_OFF },
  {
    id: "codex",
    name: "Codex",
    on: LINE_ON,
    pend: "フックが承認待ちです。Codexで/hooksを開いて承認してください。",
    off: LINE_OFF,
  },
  { id: "desktop", name: "Claude Desktop", on: LINE_ON, off: LINE_OFF },
  { id: "cursor", name: "Cursor", on: LINE_ON, off: LINE_OFF },
  { id: "agy", name: "Antigravity", on: LINE_ON, off: LINE_OFF },
  { id: "grok", name: "Grok Build", on: LINE_ON, off: LINE_OFF },
];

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
  | "failed";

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
}

/**
 * A row's state. While busy, `dir` says which way: connecting ("on") or
 * disconnecting ("off").
 */
export type Conn =
  | { state: "miss" | "off" | "pending" | "on" }
  | { state: "busy"; dir: "on" | "off" };

/**
 * The state a row starts in, from what was found. An app whose hooks need the
 * user's approval is waiting for it until the approval has been read back, so
 * an entry of ours there is "pending", never "on". An entry from another
 * install of CPersona is not ours: that row reads as not connected, and says why
 * it cannot be (`Note`).
 */
export function stateOf(app: AiApp, found: AppStatus | undefined): Conn {
  if (!found?.present) return { state: "miss" };
  if (found.ours) return { state: app.hook ? "pending" : "on" };
  return { state: "off" };
}

/** Each listed app's state, in the order of APPS. */
export function connsOf(found: AppStatus[]): Conn[] {
  return APPS.map((app) =>
    stateOf(
      app,
      found.find((f) => f.id === app.id),
    ),
  );
}

/** Connected: on, waiting for approval, or busy disconnecting. */
export function connected(c: Conn): boolean {
  return (
    c.state === "on" ||
    c.state === "pending" ||
    (c.state === "busy" && c.dir === "off")
  );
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
  /** Why the last change of this row did not happen. */
  failed?: Reason;
  through?: AppId | null;
}

/** The rows すべての接続を解除 disconnects: each connected one that may be changed. */
export function removable(conns: Conn[], notes: Note[]): AppId[] {
  return APPS.map(({ id }) => id).filter(
    (_, i) =>
      conns[i].state !== "busy" && connected(conns[i]) && !notes[i].blocked,
  );
}

function why(app: AiApp, reason: Reason): string {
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
    case "busy":
    case "changed":
    case "failed":
      return "設定を変更できませんでした。再試行すると成功する場合があります。";
  }
}

/** What a row shows. `helpOpen`: the approval steps are shown. */
export function rowView(
  app: AiApp,
  c: Conn,
  helpOpen: boolean,
  note: Note = { blocked: null },
): RowView {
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
    ...(note.blocked && { disabled: true }),
  };
  const lender = APPS.find((a) => a.id === note.through);
  // What holds now says more than what went wrong before it.
  const reason = note.blocked ?? note.failed;
  const said = (text: string) => ({
    description: reason ? why(app, reason) : text,
    warn: reason ? !note.blocked || reason === "unreadable" : false,
  });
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
        ...said(
          lender
            ? `未接続でも、${lender.name}の設定を読み込んでCPersonaを利用できる場合があります。`
            : app.off,
        ),
        status: "未接続",
        actions: [
          connect(note.blocked ? { disabled: true } : { primary: true }),
        ],
      };
    case "busy":
      return {
        description: c.dir === "on" ? app.off : app.on,
        warn: false,
        status: "処理中",
        actions: [],
      };
    case "pending":
      return {
        description: app.pend ?? app.off,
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
    case "on":
      return {
        ...said(app.on),
        status: "接続済み",
        actions: [disconnect],
      };
  }
}
