import { describe, expect, it } from "vitest";
import {
  type Action,
  APPS,
  type AppStatus,
  type Conn,
  connected,
  connsOf,
  counts,
  listed,
  type Note,
  othersText,
  type Plan,
  type Plugin,
  planLines,
  type Reason,
  removable,
  rowView,
  stalled,
  stateOf,
  type Way,
} from "./apps";

const byId = (id: string) => {
  const app = APPS.find((a) => a.id === id);
  if (!app) throw new Error(id);
  return app;
};

const found = (
  id: AppStatus["id"],
  more: Partial<AppStatus> = {},
): AppStatus => ({
  id,
  present: true,
  ours: false,
  other: false,
  unreadable: false,
  blocked: null,
  switch_blocked: null,
  undo: null,
  through: null,
  plugin: null,
  new_store: false,
  local: null,
  remote: null,
  uses: null,
  local_blocked: null,
  remote_blocked: null,
  drops_settings: false,
  ...more,
});

/** A row as "line | button | …button in the menu": the line with "!" when something is wrong,
 * a button as label#id with "*" for primary, "-" for disabled and "?" where its press asks
 * the user first. */
function drawn(id: string, c: Conn, note?: Note): string {
  const v = rowView(byId(id), c, note);
  const button = (a: Action) =>
    `${a.label}#${a.id}${a.primary ? "*" : ""}${a.disabled ? "-" : ""}${a.asks ? "?" : ""}`;
  return [
    v.warn ? `!${v.line}` : v.line,
    ...(v.main ? [button(v.main)] : []),
    ...v.more.map((a) => `…${button(a)}`),
  ].join(" | ");
}

/** What the press of a row's button asks the user to agree to, and the button that does. */
function asked(id: string, c: Conn, note: Note, button: string) {
  const v = rowView(byId(id), c, note);
  const a = [v.main, ...v.more].find((a) => a?.id === `${button}-${id}`);
  if (!a) throw new Error(`no ${button}`);
  return a.asks ? [a.asks.ok, ...a.asks.said] : [];
}

const REPLACES =
  "別の配布元のCPersonaプラグインを削除し、CPersona+のプラグインをインストールします。";
const ENDS_UNDO = "インストール後は「元に戻す」を使用できません。";
const REMOVES_SWITCHED =
  "切り替えた設定を削除します。解除後は「元に戻す」を使用できません。";

// The prototype after setup with Claude Code, Codex and Claude Desktop picked.
const AFTER_SETUP: Conn[] = [
  { state: "on" },
  { state: "pending" },
  { state: "on" },
  { state: "off" },
  { state: "off" },
  { state: "miss" },
];

describe("rowView", () => {
  it("has one line for each state, and the button that goes with it", () => {
    expect(APPS.map((a, i) => drawn(a.id, AFTER_SETUP[i]))).toEqual([
      "接続済み | 解除#b-dc-code",
      "!フックの承認が必要です | 承認の手順#b-help | …解除#b-dc-codex",
      "接続済み | 解除#b-dc-desktop",
      "未接続 | 接続#b-cn-cursor*",
      "未接続 | 接続#b-cn-agy*",
      "未検出",
    ]);
  });

  it("says only that it works while it does, whatever was wrong or offered", () => {
    const note: Note = {
      blocked: "other_install",
      switchBlocked: null,
      failed: "failed",
      plugin: "installed",
    };
    for (const dir of ["on", "off", "switch", "undo"] as const)
      expect(drawn("code", { state: "busy", dir }, note)).toBe("処理中");
    for (const state of ["on", "pending", "off"] as const)
      expect(drawn("codex", { state }, { ...note, plan: "asking" })).toBe(
        "確認中",
      );
  });

  it("offers the plugin that is missing before anything else", () => {
    const row = (state: "on" | "off", note: Omit<Note, "blocked">) =>
      drawn("codex", { state }, { blocked: null, ...note });
    expect(row("on", { plugin: "absent" })).toBe(
      "!CPersona+のプラグインがインストールされていません | インストール#b-pl-codex | …解除#b-dc-codex",
    );
    expect(row("on", { plugin: "installed" })).toBe(
      "接続済み | 解除#b-dc-codex",
    );
    expect(row("off", { plugin: "absent" })).toBe("未接続 | 接続#b-cn-codex*");
    expect(row("off", { plugin: "installed" })).toBe(
      "未接続、プラグインのみインストール済みです | 接続#b-cn-codex* | …解除#b-dc-codex",
    );
    // Nothing is offered where nothing may be changed.
    expect(
      drawn(
        "code",
        { state: "on" },
        { blocked: "unsupported", plugin: "absent" },
      ),
    ).toBe(
      "!AIアプリが読み込む設定ファイルを特定できないため接続できません | 解除#b-dc-code-",
    );
  });

  it("asks before another marketplace's plugin is removed", () => {
    const other: Note = { blocked: null, plugin: "other" };
    expect(drawn("code", { state: "on" }, other)).toBe(
      "!別の配布元のCPersonaプラグインを使用中です | プラグイン切り替え#b-pl-code? | …解除#b-dc-code",
    );
    expect(drawn("code", { state: "off" }, other)).toBe(
      "未接続 | 接続#b-cn-code*?",
    );
    expect(asked("code", { state: "on" }, other, "b-pl")).toEqual([
      "切り替える",
      REPLACES,
    ]);
    expect(asked("code", { state: "off" }, other, "b-cn")).toEqual([
      "接続する",
      REPLACES,
    ]);
  });

  it("tells a plugin that could not be installed from one that could not be removed", () => {
    const row = (state: "on" | "pending", note: Omit<Note, "blocked">) =>
      drawn("codex", { state }, { blocked: null, failed: "plugin", ...note });
    expect(row("on", { plugin: "absent", asked: "on" })).toBe(
      "!プラグインのインストールに失敗しました | インストール#b-pl-codex | …解除#b-dc-codex",
    );
    const stays = "!プラグインの削除に失敗しました";
    expect(row("on", { plugin: "installed", asked: "off" })).toBe(
      `${stays} | 解除#b-dc-codex`,
    );
    expect(row("pending", { plugin: "unapproved", asked: "off" })).toBe(
      `${stays} | 承認の手順#b-help | …解除#b-dc-codex`,
    );
    // The plugin was gone already, so what failed is neither.
    expect(row("on", { plugin: "absent", asked: "off" })).toBe(
      "!設定の変更に失敗しました | インストール#b-pl-codex | …解除#b-dc-codex",
    );
  });

  it("names the file that keeps the plugin from being removed", () => {
    expect(
      drawn(
        "code",
        { state: "on" },
        {
          blocked: null,
          plugin: null,
          failed: "plugin_settings",
          asked: "off",
        },
      ),
    ).toBe(
      "!settings.jsonを読み取れないため解除に失敗しました | 解除#b-dc-code",
    );
  });

  it("offers to remove a plugin left alone whatever is in the way of connecting", () => {
    const buttons = (blocked: Reason) =>
      drawn("code", { state: "off" }, { blocked, plugin: "installed" })
        .split(" | ")
        .slice(1);
    const remove = "解除#b-dc-code";
    for (const blocked of ["other_install", "unreadable", "newer"] as const)
      expect(buttons(blocked)).toEqual([remove]);
    expect(buttons("store_settings")).toEqual([
      "記録先を変更#b-st-code",
      `…${remove}`,
    ]);
    expect(buttons("not_set_up")).toEqual([
      "セットアップを開く#b-su-code",
      `…${remove}`,
    ]);
    // Nothing is changed where it is not known which file the app reads.
    expect(buttons("unsupported")).toEqual([`${remove}-`]);
  });

  it("offers no connecting where it is blocked, but what helps, and says why", () => {
    const row = (blocked: Reason) =>
      drawn("cursor", { state: "off" }, { blocked });
    expect(row("not_set_up")).toBe(
      "!初回セットアップが未完了のため接続できません | セットアップを開く#b-su-cursor",
    );
    expect(row("store_settings")).toBe(
      "!同じ記録先を別のAIアプリが異なる設定で使用中のため接続できません | 記録先を変更#b-st-cursor",
    );
    expect(row("store_settings_last")).toBe(
      "!記録先の前回の設定がCPersona+と異なるため接続できません | 記録先を変更#b-st-cursor",
    );
    expect(row("newer")).toBe(
      "!使用中のCPersonaのバージョンが新しいため接続できません",
    );
    expect(row("unsupported")).toBe(
      "!AIアプリが読み込む設定ファイルを特定できないため接続できません",
    );
    expect(row("not_opened")).toBe(
      "!インストール後にAIアプリを一度も起動していないため接続できません",
    );
    expect(row("unreadable")).toBe(
      "!AIアプリの設定ファイルの読み取りに失敗しました",
    );
  });

  it("warns of a change that did not happen, and offers it again", () => {
    const row = (state: "on" | "off", failed: Reason, way: Way = "on") =>
      drawn("codex", { state }, { blocked: null, failed, asked: way });
    expect(row("off", "no_command")).toBe(
      "!AIアプリのコマンドが見つからないため設定を変更していません | 接続#b-cn-codex*",
    );
    expect(row("off", "no_copy")).toBe(
      "!バックアップの作成に失敗したため設定を変更していません | 接続#b-cn-codex*",
    );
    for (const reason of ["failed", "changed", "busy"] as const)
      expect(row("on", reason, "off")).toBe(
        "!設定の変更に失敗しました | 解除#b-dc-codex",
      );
    // A reason of a later app than this screen knows is a plain failure too.
    expect(row("off", "new_reason" as Reason)).toMatch(
      /^!設定の変更に失敗しました \|/,
    );
    // What holds now is said rather than what went wrong before.
    expect(
      drawn("codex", { state: "off" }, { blocked: "newer", failed: "failed" }),
    ).toBe("!使用中のCPersonaのバージョンが新しいため接続できません");
    // Where connecting is free again, that is offered and not what was in its way, and it
    // was connecting that did not happen, not a switch.
    const again = (reason: Reason) => row("off", reason).split(" | ");
    const CONNECT = "接続#b-cn-codex*";
    expect(again("store_settings")).toEqual([
      "!同じ記録先を別のAIアプリが異なる設定で使用中のため接続できません",
      CONNECT,
    ]);
    expect(again("store_settings_last")).toEqual([
      "!記録先の前回の設定がCPersona+と異なるため接続できません",
      CONNECT,
    ]);
    expect(again("newer")).toEqual([
      "!使用中のCPersonaのバージョンが新しいため接続できません",
      CONNECT,
    ]);
    expect(again("not_set_up")).toEqual([
      "!初回セットアップが未完了のため接続できません",
      CONNECT,
    ]);
  });

  it("opens the setup where a plugin or a switch needs it, and says which of them does", () => {
    const row = (note: Partial<Note>) =>
      drawn(
        "code",
        { state: "on" },
        { blocked: null, failed: "not_set_up", ...note },
      );
    // The row is connected, so it is not connecting that could not be done.
    expect(row({ plugin: "absent", asked: "on" })).toBe(
      "!初回セットアップが未完了のためインストールできません | セットアップを開く#b-su-code | …インストール#b-pl-code | …解除#b-dc-code",
    );
    expect(
      row({
        plugin: "installed",
        asked: "switch",
        other: true,
        switchBlocked: "not_set_up",
      }),
    ).toBe(
      "!初回セットアップが未完了のため切り替えできません | セットアップを開く#b-su-code | …解除#b-dc-code",
    );
  });

  it("keeps the approval steps within reach while the approval is waited for", () => {
    const codex = (note: Partial<Note>) =>
      drawn(
        "codex",
        { state: "pending" },
        { blocked: null, plugin: "unapproved", ...note },
      );
    expect(
      codex({
        other: true,
        switchBlocked: "not_set_up",
        failed: "not_set_up",
        asked: "switch",
      }),
    ).toBe(
      "!初回セットアップが未完了のため切り替えできません | セットアップを開く#b-su-codex | …承認の手順#b-help | …解除#b-dc-codex",
    );
    expect(codex({ blocked: "store_settings" })).toBe(
      "!同じ記録先を別のAIアプリが異なる設定で使用中のため接続できません | 記録先を変更#b-st-codex | …承認の手順#b-help | …解除#b-dc-codex",
    );
    expect(codex({ blocked: "unsupported" })).toBe(
      "!AIアプリが読み込む設定ファイルを特定できないため接続できません | 承認の手順#b-help | …解除#b-dc-codex-",
    );
  });

  it("asks before connecting when that begins another store", () => {
    const NEW =
      "既存の記録先は追加の設定があるため使用できず、接続後は新しい空の記録先を使用します。既存の記憶は削除されません。";
    const note: Note = { blocked: null, newStore: true };
    expect(drawn("cursor", { state: "off" }, note)).toBe(
      "未接続 | 接続#b-cn-cursor*?",
    );
    expect(asked("cursor", { state: "off" }, note, "b-cn")).toEqual([
      "接続する",
      NEW,
    ]);
    // Each thing the press comes to is said.
    const both: Note = { ...note, plugin: "other" };
    expect(asked("code", { state: "off" }, both, "b-cn")).toEqual([
      "接続する",
      NEW,
      REPLACES,
    ]);
    // Once connected, the store is the one the entry names.
    expect(asked("code", { state: "on" }, both, "b-pl")).toEqual([
      "切り替える",
      REPLACES,
    ]);
  });
});

describe("an entry of another install", () => {
  const THERE = "未接続、CPersona+以外でインストールしたCPersonaを使用中です";
  const row = (note: Partial<Note>) =>
    drawn(
      "cursor",
      { state: "off" },
      { blocked: "other_install", switchBlocked: null, ...note },
    );

  it("can be switched, in place of connecting beside it", () => {
    expect(row({})).toBe(`${THERE} | 切り替え#b-sw-cursor*`);
  });

  it("is offered for such an entry alone", () => {
    expect(row({ blocked: null })).toBe("未接続 | 接続#b-cn-cursor*");
    expect(row({ blocked: "not_set_up" })).not.toContain("b-sw-cursor");
  });

  it("says why it cannot be, and offers neither", () => {
    const why = (switchBlocked: Reason) => row({ switchBlocked });
    // One on a server is no fault.
    expect(why("remote")).toBe(
      "未接続、ネットワーク上のCPersonaのため切り替え対象外です",
    );
    expect(why("not_told")).toBe(
      "!設定内容を確認できないため切り替えできません",
    );
    expect(why("store_settings")).toBe(
      "!同じ記録先を別のAIアプリが異なる設定で使用中のため切り替えできません",
    );
    expect(why("store_settings_last")).toBe(
      "!記録先の前回の設定がこのAIアプリと異なるため切り替えできません",
    );
    expect(why("newer")).toBe(
      "!使用中のCPersonaのバージョンが新しいため切り替えできません",
    );
    expect(why("unversioned")).toBe(
      "!CPersonaのバージョンを確認できないため切り替えできません",
    );
    expect(why("folder_only")).toBe(
      "!特定のフォルダーでのみ有効な設定のため切り替え対象外です",
    );
    expect(why("turned_off")).toBe(
      "!AIアプリ側で無効に設定されているため切り替えできません",
    );
    expect(why("not_set_up")).toBe(
      "!初回セットアップが未完了のため切り替えできません | セットアップを開く#b-su-cursor",
    );
    // The entry is another app's, whose servers this one takes: that row says more.
    expect(why("other_install")).toBe(THERE);
    expect(row({ switchBlocked: undefined })).toBe(THERE);
  });

  it("says why a switch did not happen, and offers it again", () => {
    const tried = (failed: Reason) => row({ failed, asked: "switch" });
    const AGAIN = " | 切り替え#b-sw-cursor*";
    expect(tried("unversioned")).toBe(
      `!CPersonaのバージョンを確認できないため切り替えできません${AGAIN}`,
    );
    // It was the switch that a newer one kept from being made, not a connection.
    expect(tried("newer")).toBe(
      `!使用中のCPersonaのバージョンが新しいため切り替えできません${AGAIN}`,
    );
    expect(tried("changed")).toBe(`!設定の変更に失敗しました${AGAIN}`);
    expect(tried("no_copy")).toBe(
      `!バックアップの作成に失敗したため設定を変更していません${AGAIN}`,
    );
    // Once it cannot be switched any more, that is what counts.
    expect(
      row({ failed: "changed", asked: "switch", switchBlocked: "folder_only" }),
    ).toBe("!特定のフォルダーでのみ有効な設定のため切り替え対象外です");
  });

  it("can be put back once switched, until the file changed", () => {
    const on = (undo: Note["undo"], more: Partial<Note> = {}) =>
      drawn("cursor", { state: "on" }, { blocked: null, undo, ...more });
    expect(on("ready")).toBe(
      "接続済み | 解除#b-dc-cursor? | …元に戻す#b-un-cursor?",
    );
    // With no way back there is none to lose, and 解除 acts at once.
    expect(on("changed")).toBe("接続済み | 解除#b-dc-cursor");
    expect(on("ready", { blocked: "unsupported" })).toBe(
      "!AIアプリが読み込む設定ファイルを特定できないため接続できません | 解除#b-dc-cursor-?",
    );
    // Disconnecting takes the switched entry with it, and the way back too.
    expect(
      asked(
        "cursor",
        { state: "on" },
        { blocked: null, undo: "ready" },
        "b-dc",
      ),
    ).toEqual(["解除する", REMOVES_SWITCHED]);
    // What it was switched from may be older than what has used the store since.
    expect(
      asked(
        "cursor",
        { state: "on" },
        { blocked: null, undo: "ready" },
        "b-un",
      ),
    ).toEqual([
      "元に戻す",
      "切り替え前のCPersonaが古いバージョンの場合、記録先の読み取りに失敗する場合があります。",
    ]);
  });

  it("is still offered, or said to be there, beside the MCP line", () => {
    const beside = (more: Partial<Note>) =>
      drawn(
        "cursor",
        { state: "on" },
        { blocked: null, other: true, switchBlocked: null, ...more },
      );
    const REST = "接続済み、別のCPersonaの設定も残っています";
    expect(beside({})).toBe(
      `${REST} | 切り替え#b-sw-cursor* | …解除#b-dc-cursor`,
    );
    expect(beside({ undo: "ready" })).toBe(
      `${REST} | 切り替え#b-sw-cursor* | …元に戻す#b-un-cursor? | …解除#b-dc-cursor?`,
    );
    expect(beside({ switchBlocked: "folder_only" })).toBe(
      `${REST} | 解除#b-dc-cursor`,
    );
    expect(beside({ blocked: "unsupported" })).not.toContain("b-sw-cursor");
    // Nothing of another install is there.
    expect(beside({ other: false })).toBe("接続済み | 解除#b-dc-cursor");
    expect(beside({ failed: "unversioned", asked: "switch" })).toBe(
      "!CPersonaのバージョンを確認できないため切り替えできません | 切り替え#b-sw-cursor* | …解除#b-dc-cursor",
    );
    // The plugin that is missing comes first, and the rest keeps its order.
    expect(beside({ plugin: "absent", undo: "ready" })).toBe(
      "!CPersona+のプラグインがインストールされていません | インストール#b-pl-cursor? | …切り替え#b-sw-cursor* | …元に戻す#b-un-cursor? | …解除#b-dc-cursor?",
    );
  });

  it("asks before a plugin takes the way back away", () => {
    const code = (more: Partial<Note>) =>
      asked("code", { state: "on" }, { blocked: null, ...more }, "b-pl");
    expect(code({ plugin: "absent", undo: "ready" })).toEqual([
      "インストールする",
      ENDS_UNDO,
    ]);
    expect(code({ plugin: "other", undo: "ready" })).toEqual([
      "切り替える",
      REPLACES,
      ENDS_UNDO,
    ]);
    // With no way back there is none to lose, and the press acts at once.
    expect(code({ plugin: "absent", undo: "changed" })).toEqual([]);
  });

  it("is switched where only the app's plugin was left, which can be removed", () => {
    expect(
      drawn(
        "code",
        { state: "off" },
        { blocked: "other_install", switchBlocked: null, plugin: "installed" },
      ),
    ).toBe(`${THERE} | 切り替え#b-sw-code* | …解除#b-dc-code`);
  });

  it("says that a way back that has gone was not taken", () => {
    const row = (failed: Reason, asked: Way) =>
      drawn(
        "cursor",
        { state: "on" },
        { blocked: null, undo: "changed", failed, asked },
      );
    expect(row("changed", "undo")).toBe(
      "!切り替え前の設定に戻せませんでした | 解除#b-dc-cursor",
    );
    expect(row("changed", "off")).toBe(
      "!設定の変更に失敗しました | 解除#b-dc-cursor",
    );
    // What else kept it from being taken is said as for any other change.
    expect(row("no_copy", "undo")).toBe(
      "!バックアップの作成に失敗したため設定を変更していません | 解除#b-dc-cursor",
    );
    expect(row("failed", "undo")).toBe(
      "!設定の変更に失敗しました | 解除#b-dc-cursor",
    );
  });

  it("can be switched while Codex waits for the approval", () => {
    const codex = (switchBlocked: Reason | null) =>
      drawn(
        "codex",
        { state: "pending" },
        { blocked: null, plugin: "unapproved", other: true, switchBlocked },
      );
    const WAITS = "!フックの承認が必要です | 承認の手順#b-help";
    expect(codex(null)).toBe(
      `${WAITS} | …切り替え#b-sw-codex* | …解除#b-dc-codex`,
    );
    expect(codex("folder_only")).toBe(`${WAITS} | …解除#b-dc-codex`);
  });

  it("leaves a row connected or not while it is switched or put back", () => {
    expect(connected({ state: "busy", dir: "switch" })).toBe(false);
    expect(connected({ state: "busy", dir: "undo" })).toBe(true);
    // One beside the MCP line: the row stays connected.
    expect(connected({ state: "busy", dir: "switch", from: "on" })).toBe(true);
  });
});

const PLAN: Plan = {
  entry: "memory",
  starts: "uvx",
  from: "2.6.7",
  to: "2.7.0b1",
  store: "/Users/someone/memory.db",
  keeps: ["EMBEDDING_API_KEY", "timeout"],
  others: [],
};

describe("planLines", () => {
  const lines = (more: Partial<Plan>) =>
    planLines({ ...PLAN, ...more }).map((l) => `${l.label}: ${l.value}`);

  it("says what changes and what stays, by name", () => {
    expect(lines({})).toEqual([
      "設定名: memory",
      "現在のCPersona: 2.6.7(uvxで起動)",
      "切り替え後のCPersona: 2.7.0b1(CPersona+付属)",
      "記録先: /Users/someone/memory.db",
      "変更されない設定: EMBEDDING_API_KEY、timeout",
    ]);
    expect(lines({ store: "C:\\Users\\a/m.db" })[3]).toBe(
      "記録先: C:\\Users\\a\\m.db",
    );
    expect(lines({ keeps: [] })[4]).toBe("変更されない設定: なし");
    expect(lines({ starts: "checkout" })[1]).toBe(
      "現在のCPersona: 2.6.7(ソースコードから起動)",
    );
  });
});

describe("othersText", () => {
  it("names the AI apps that stay on another install, and says to switch them", () => {
    expect(othersText(PLAN)).toBe(null);
    const said = othersText({ ...PLAN, others: ["grok", "code"] });
    expect(said).toBe(
      "同じ記録先を使用するClaude Code、Grok Buildも、あわせて切り替えることを推奨します。",
    );
  });
});

describe("an app that may load CPersona through another's settings", () => {
  const through = (state: "on" | "off", note: Partial<Note> = {}) =>
    drawn("grok", { state }, { blocked: null, through: "code", ...note });

  it("says so while it is not connected itself, and may still be connected", () => {
    expect(through("off")).toBe(
      "未接続、Claude Codeの設定でCPersonaを使用する場合があります | 接続#b-cn-grok*",
    );
    expect(through("off", { through: "cursor" })).toMatch(
      /^未接続、Cursorの設定でCPersonaを使用する場合があります /,
    );
    expect(through("on")).toBe("接続済み | 解除#b-dc-grok");
  });

  it("says first why it is blocked, or what went wrong", () => {
    expect(through("off", { blocked: "not_set_up" })).toBe(
      "!初回セットアップが未完了のため接続できません | セットアップを開く#b-su-grok",
    );
    expect(through("off", { failed: "failed" })).toBe(
      "!設定の変更に失敗しました | 接続#b-cn-grok*",
    );
  });
});

describe("removable", () => {
  const free: Note[] = APPS.map(() => ({ blocked: null }));

  it("is every connected row that nothing blocks and that is not changing", () => {
    // Codex waits for approval, and is disconnected with the rest.
    expect(removable(AFTER_SETUP, free)).toEqual(["code", "codex", "desktop"]);
    const conns: Conn[] = [...AFTER_SETUP];
    conns[0] = { state: "busy", dir: "off" };
    conns[3] = { state: "busy", dir: "on" };
    expect(removable(conns, free)).toEqual(["codex", "desktop"]);
    const notes = [...free];
    notes[2] = { blocked: "unsupported" };
    // A change that failed before does not keep a row.
    notes[1] = { blocked: null, failed: "failed" };
    expect(removable(conns, notes)).toEqual(["codex"]);
  });
});

describe("counts and the filter", () => {
  it("counts every app, found or not, and the connected ones", () => {
    expect(counts(AFTER_SETUP)).toEqual({ all: 6, on: 3, off: 3 });
    const none: Conn[] = APPS.map((a) => ({
      state: a.id === "grok" ? "miss" : "off",
    }));
    expect(counts(none)).toEqual({ all: 6, on: 0, off: 6 });
  });

  it("counts a row being disconnected as connected, and one being connected as not", () => {
    const busy: Conn[] = [...AFTER_SETUP];
    busy[0] = { state: "busy", dir: "off" };
    busy[3] = { state: "busy", dir: "on" };
    expect(counts(busy)).toEqual({ all: 6, on: 3, off: 3 });
    expect(connected({ state: "busy", dir: "off" })).toBe(true);
    expect(connected({ state: "busy", dir: "on" })).toBe(false);
  });

  it("counts a row whose plugin alone is being changed as what it is", () => {
    expect(connected({ state: "busy", dir: "on", from: "on" })).toBe(true);
    expect(connected({ state: "busy", dir: "off", from: "pending" })).toBe(
      true,
    );
    expect(connected({ state: "busy", dir: "off", from: "off" })).toBe(false);
  });

  it("lists the connected rows under 接続済み and the rest, the missing app too, under 未接続", () => {
    const ids = (filter: string) =>
      APPS.filter((_, i) => listed(AFTER_SETUP[i], filter)).map((a) => a.id);
    expect(ids("all")).toEqual([
      "code",
      "codex",
      "desktop",
      "cursor",
      "agy",
      "grok",
    ]);
    expect(ids("on")).toEqual(["code", "codex", "desktop"]);
    expect(ids("off")).toEqual(["cursor", "agy", "grok"]);
  });
});

describe("stateOf", () => {
  it("is missing when the app was not found, or not answered for", () => {
    expect(stateOf(byId("code"), found("code", { present: false }))).toEqual({
      state: "miss",
    });
    expect(stateOf(byId("code"), undefined)).toEqual({ state: "miss" });
  });

  it("is connected for an entry of ours, but only waiting where hooks need approval", () => {
    expect(stateOf(byId("code"), found("code", { ours: true }))).toEqual({
      state: "on",
    });
    const codex = (plugin: Plugin | null, ours = true) =>
      stateOf(byId("codex"), found("codex", { ours, plugin })).state;
    expect(codex("unapproved")).toBe("pending");
    expect(codex("installed")).toBe("on");
    // Without CPersona+'s plugin there are no hooks to wait for.
    expect(codex("absent")).toBe("on");
    expect(codex("other")).toBe("on");
    expect(codex(null)).toBe("on");
    // Nor is an app connected for its plugin alone.
    expect(codex("unapproved", false)).toBe("off");
  });

  it("is not connected for no entry, another install's entry, or unreadable settings", () => {
    for (const more of [{}, { other: true }, { unreadable: true }]) {
      expect(stateOf(byId("cursor"), found("cursor", more))).toEqual({
        state: "off",
      });
    }
  });

  it("puts what was found in the screen's order, whatever order it came in", () => {
    const list = [
      found("grok", { present: false }),
      found("desktop", { ours: true }),
      found("code"),
    ];
    expect(connsOf(list).map((c) => c.state)).toEqual([
      "off",
      "miss",
      "on",
      "miss",
      "miss",
      "miss",
    ]);
  });
});

describe("a CPersona that does not start", () => {
  const SAID =
    "!インストールしたCPersonaの起動に失敗しました | セットアップを開く#b-su-cursor";
  const row = (state: "off" | "on", note: Note) =>
    drawn("cursor", { state }, stalled({ state }, note));

  it("is not given to an AI app, by connecting or by a switch", () => {
    expect(row("off", { blocked: null })).toBe(SAID);
    expect(row("off", { blocked: "other_install", switchBlocked: null })).toBe(
      SAID,
    );
  });

  it("leaves what is in the way already, and lets a connection be removed", () => {
    expect(row("off", { blocked: "unreadable" })).toBe(
      "!AIアプリの設定ファイルの読み取りに失敗しました",
    );
    expect(row("on", { blocked: null, undo: "ready" })).toBe(
      "接続済み | 解除#b-dc-cursor? | …元に戻す#b-un-cursor?",
    );
  });
});
