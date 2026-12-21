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

// The prototype draws Grok Build only as an app it did not find, so it has no
// texts of its own; once found it is offered the same one MCP line as Claude
// Desktop and Cursor, with their texts.
const LINE_ON = "MCPの設定を1行追加済みです。";
const LINE_OFF = "MCPの設定を1行追加します。";
const PLUGIN_OFF = "MCPの設定1行とプラグインをインストールします。";
const PLUGIN_ON = "MCPの設定1行とプラグインをインストール済みです。";

export const APPS: AiApp[] = [
  { id: "code", name: "Claude Code", on: PLUGIN_ON, off: PLUGIN_OFF },
  {
    id: "codex",
    name: "Codex",
    hook: true,
    on: PLUGIN_ON,
    pend: "フックが承認待ちです。Codexで/hooksを開いて承認してください。",
    off: PLUGIN_OFF,
  },
  { id: "desktop", name: "Claude Desktop", on: LINE_ON, off: LINE_OFF },
  { id: "cursor", name: "Cursor", on: LINE_ON, off: LINE_OFF },
  {
    id: "agy",
    name: "Antigravity",
    on: "発言時および会話圧縮後に動作するフックはありません。",
    off: PLUGIN_OFF,
  },
  { id: "grok", name: "Grok Build", on: LINE_ON, off: LINE_OFF },
];

/** What the app found for one AI app (the connections_status command). */
export interface AppStatus {
  id: AppId;
  present: boolean;
  ours: boolean;
  other: boolean;
  unreadable: boolean;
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
 * install of CPersona is not ours; until the screen can offer to switch it,
 * that row reads as not connected.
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

export interface Action {
  label: string;
  id: string;
  /** What the button does: connect, disconnect, or show the approval steps. */
  does: "cn" | "dc" | "help";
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

/** What a row shows. `helpOpen`: the approval steps are shown. */
export function rowView(app: AiApp, c: Conn, helpOpen: boolean): RowView {
  const connect = (more: Partial<Action>): Action => ({
    label: "接続",
    id: `b-cn-${app.id}`,
    does: "cn",
    ...more,
  });
  const disconnect: Action = {
    label: "解除",
    id: `b-dc-${app.id}`,
    does: "dc",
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
        description: app.off,
        warn: false,
        status: "未接続",
        actions: [connect({ primary: true })],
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
        description: app.on,
        warn: false,
        status: "接続済み",
        actions: [disconnect],
      };
  }
}
