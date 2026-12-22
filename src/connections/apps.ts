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
  | "failed"
  | "remote"
  | "not_told"
  | "newer"
  | "unversioned"
  | "folder_only"
  | "turned_off";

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
  /**
   * The other app whose settings hold the MCP line and whose servers this app may
   * load too, so that it can use CPersona without a line of its own.
   */
  through: AppId | null;
}

/** A row's state. While busy, `dir` says which way, and `on` whether it was connected
 * before. */
export type Conn =
  | { state: "miss" | "off" | "pending" | "on" }
  | { state: "busy"; dir: Way; on?: boolean };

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

/** Connected: on, waiting for approval, or busy leaving that, or with one more entry. */
export function connected(c: Conn): boolean {
  return (
    c.state === "on" ||
    c.state === "pending" ||
    (c.state === "busy" && (c.dir === "off" || c.dir === "undo" || !!c.on))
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

/** Connect ("on") or disconnect ("off"); have the entry of another install start the
 * app's own CPersona ("switch"), or put that entry back ("undo"). */
export type Way = "on" | "off" | "switch" | "undo";

export interface Action {
  label: string;
  id: string;
  /** What the button does: change the row that way, ask what a switch would do, or show
   * the approval steps. */
  does: Exclude<Way, "switch"> | "plan" | "help";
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
  /** An entry of another install is there. */
  other?: boolean;
  switchBlocked?: Reason | null;
  undo?: AppStatus["undo"];
  /** What a switch would do, for the user to agree to; "asking" until it is known. */
  plan?: Plan | "asking";
}

/** Whether a row offers to switch the entry of another install, in the way of the MCP line
 * or beside it: the app said that nothing is in the way of that. */
function switchable(note: Note): boolean {
  const there = note.blocked ? note.blocked === "other_install" : note.other;
  return !!there && note.switchBlocked === null;
}

const STARTS: Record<Plan["starts"], string> = {
  uvx: "uvxで起動するCPersona",
  pipx: "pipxで起動するCPersona",
  uv: "uvで起動するCPersona",
  command: "cpersonaコマンドで起動するCPersona",
  python: "Pythonで起動するCPersona",
  checkout: "ソースコードから起動するCPersona",
};

/** What a plan says, as labelled lines; `id` where the value is an identifier. */
export function planLines(
  plan: Plan,
): { label: string; value: string; id?: boolean }[] {
  return [
    { label: "設定名", value: plan.entry, id: true },
    { label: "現在", value: `${STARTS[plan.starts]} ${plan.from}` },
    { label: "切り替え後", value: `CPersona+に付属するCPersona ${plan.to}` },
    { label: "記録先", value: plan.store, id: true },
    plan.keeps.length
      ? { label: "引き継ぐ設定", value: plan.keeps.join("、"), id: true }
      : { label: "引き継ぐ設定", value: "なし" },
  ];
}

/** What a plan says of the AI apps that stay on another install; null when there is none. */
export function othersText(plan: Plan): string | null {
  const names = APPS.filter((a) => plan.others.includes(a.id));
  return names.length
    ? `同じ記録先を使用する他の設定（${names.map((a) => a.name).join("、")}）は、引き続き現在のCPersonaを起動します。CPersonaのバージョンが異なると記録先を正しく読み取れない場合があるため、これらの設定も切り替えることを推奨します。`
    : null;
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
    case "remote":
      return "ネットワーク上のCPersonaに接続する設定のため、切り替えの対象外です。";
    case "not_told":
      return "この設定、または同じ記録先を使用する他の設定で、記録先・起動方法・設定内容のいずれかを確認できないため、切り替えの対象外です。";
    case "newer":
      return "CPersona+に付属するCPersonaより新しいバージョンが記録先を使用しているため、切り替えられません。";
    case "unversioned":
      return "設定済みのCPersonaのバージョンを確認できないため、切り替えられません。";
    case "folder_only":
      return "特定のフォルダーでのみ有効な設定のため、切り替えの対象外です。";
    case "turned_off":
      return "無効に設定されているため、切り替えの対象外です。有効にしてから、もう一度確認してください。";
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

/** Why the entry of another install cannot be switched to the app's own CPersona, where
 * that is not what the row says already. */
function whyNoSwitch(app: AiApp, reason: Note["switchBlocked"]): string {
  if (!reason || reason === "other_install") return "";
  return reason === "store_settings"
    ? "同じ記録先が異なる設定でも使用されているため、切り替えるとCPersonaが一方の接続を拒否します。"
    : why(app, reason);
}

const SWITCHED = "CPersona+に付属するCPersonaに切り替え済みです。";

/** What a connected row says: of its MCP line, once it was switched also whether that can
 * be undone, and of an entry of another install that is still there. */
function onText(app: AiApp, note: Note): string {
  const line = {
    ready: `${SWITCHED}元に戻すと、CPersonaのバージョンによっては記録先を正しく読み取れない場合があります。`,
    changed: `${SWITCHED}切り替え後に設定ファイルが変更されたため、元の設定には戻せません。`,
  };
  const rest = `CPersona+以外で導入されたCPersonaの設定も残っています。${whyNoSwitch(app, note.switchBlocked)}`;
  return (note.undo ? line[note.undo] : app.on) + (note.other ? rest : "");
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
  const said = (text: string) => ({
    description:
      reason === "other_install"
        ? why(app, reason) +
          (offers
            ? "CPersona+に付属するCPersonaに切り替えられます。"
            : whyNoSwitch(app, note.switchBlocked))
        : reason
          ? why(app, reason)
          : text,
    warn: reason ? reason !== note.blocked || reason === "unreadable" : false,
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
        status: note.plan === "asking" ? "確認中" : "未接続",
        actions: offers
          ? // Once it is known what a switch does, the buttons are below that.
            note.plan
            ? []
            : [plan]
          : [connect(note.blocked ? { disabled: true } : { primary: true })],
      };
    case "busy": {
      // What the state it is leaving says.
      const line = note.undo ? SWITCHED : app.on;
      return {
        description: {
          on: app.off,
          off: line,
          switch: c.on ? line : why(app, "other_install"),
          undo: SWITCHED,
        }[c.dir],
        warn: false,
        status: "処理中",
        actions: [],
      };
    }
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
        ...said(onText(app, note)),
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
              disconnect,
            ],
      };
  }
}
