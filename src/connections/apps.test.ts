import { describe, expect, it } from "vitest";
import {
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
  ...more,
});

/** A row as the prototype's DOM reads: description (with "!" when a warning),
 * status, and each button as label#id with "*" for primary and "-" for disabled. */
function drawn(id: string, c: Conn, help = false, note?: Note): string {
  const v = rowView(byId(id), c, help, note);
  const buttons = v.actions.map(
    (a) => `${a.label}#${a.id}${a.primary ? "*" : ""}${a.disabled ? "-" : ""}`,
  );
  return [v.warn ? `!${v.description}` : v.description, v.status, ...buttons]
    .join(" | ")
    .trim();
}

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
  it("draws each state as the prototype does", () => {
    expect(APPS.map((a, i) => drawn(a.id, AFTER_SETUP[i]))).toEqual([
      "MCPの設定を1行追加済みです。 | 接続済み | 解除#b-dc-code",
      "!フックが承認待ちです。Codexで/hooksを開いて承認してください。 | 承認待ち | 手順を表示#b-help | 解除#b-dc-codex",
      "MCPの設定を1行追加済みです。 | 接続済み | 解除#b-dc-desktop",
      "MCPの設定を1行追加します。 | 未接続 | 接続#b-cn-cursor*",
      "MCPの設定を1行追加します。 | 未接続 | 接続#b-cn-agy*",
      "このPCでは検出されませんでした。 | 未検出 | 接続#b-cn-grok-",
    ]);
  });

  it("names the approval steps' button by whether they are shown", () => {
    expect(drawn("codex", { state: "pending" }, true)).toBe(
      "!フックが承認待ちです。Codexで/hooksを開いて承認してください。 | 承認待ち | 手順を非表示#b-help | 解除#b-dc-codex",
    );
  });

  it("while busy, shows the text of the state it is leaving and no button", () => {
    expect(drawn("code", { state: "busy", dir: "off" })).toBe(
      "MCPの設定を1行追加済みです。 | 処理中",
    );
    expect(drawn("cursor", { state: "busy", dir: "on" })).toBe(
      "MCPの設定を1行追加します。 | 処理中",
    );
  });

  it("speaks of the one MCP line alone where no plugin is told of", () => {
    for (const app of APPS) {
      expect(drawn(app.id, { state: "on" })).toBe(
        `MCPの設定を1行追加済みです。 | 接続済み | 解除#b-dc-${app.id}`,
      );
      expect(drawn(app.id, { state: "off" })).toBe(
        `MCPの設定を1行追加します。 | 未接続 | 接続#b-cn-${app.id}*`,
      );
    }
  });

  it("speaks of the plugin as the prototype does where one is told of", () => {
    const row = (state: "on" | "off", plugin: Plugin) =>
      drawn("code", { state }, false, { blocked: null, plugin });
    expect(row("off", "absent")).toBe(
      "MCPの設定1行とプラグインをインストールします。 | 未接続 | 接続#b-cn-code*",
    );
    expect(row("on", "installed")).toBe(
      "MCPの設定1行とプラグインをインストール済みです。 | 接続済み | 解除#b-dc-code",
    );
  });

  it("says while busy what is there until it is done, whichever way it goes", () => {
    const row = (
      dir: "on" | "off",
      from: "on" | "pending" | "off",
      plugin: Plugin,
    ) =>
      drawn("codex", { state: "busy", dir, from }, false, {
        blocked: null,
        plugin,
      }).replace(" | 処理中", "");
    expect(row("on", "off", "absent")).toBe(
      "MCPの設定1行とプラグインをインストールします。",
    );
    expect(row("off", "on", "installed")).toBe(
      "MCPの設定1行とプラグインをインストール済みです。",
    );
    expect(row("off", "pending", "unapproved")).toBe(
      "MCPの設定1行とプラグインをインストール済みです。",
    );
    // A connected app without the plugin, or with another one, has no plugin of ours.
    for (const dir of ["on", "off"] as const) {
      expect(row(dir, "on", "absent")).toBe(
        "MCPの設定1行は追加済みです。プラグインが未インストールです。",
      );
      expect(row(dir, "on", "other")).toMatch(
        /^別の配布元のCPersonaプラグインがインストール済みです。/,
      );
    }
    // Nor is there an entry where only the plugin is being removed.
    expect(row("off", "off", "installed")).toBe(
      "MCPの設定はなく、CPersona+のプラグインのみインストール済みです。",
    );
  });

  it("says before the press that another marketplace's plugin will be removed", () => {
    const row = (state: "on" | "off") =>
      drawn("code", { state }, false, { blocked: null, plugin: "other" });
    expect(row("off")).toBe(
      "MCPの設定1行とプラグインをインストールします。別の配布元からインストールされたCPersonaのプラグインは削除されます。 | 未接続 | 接続#b-cn-code*",
    );
    expect(row("on")).toBe(
      "別の配布元のCPersonaプラグインがインストール済みです。「プラグイン切り替え」で削除し、CPersona+のプラグインをインストールします。 | 接続済み | プラグイン切り替え#b-pl-code | 解除#b-dc-code",
    );
  });

  it("offers what is missing and to remove what is there", () => {
    const row = (state: "on" | "off", note: Omit<Note, "blocked">) =>
      drawn("codex", { state }, false, { blocked: null, ...note });
    expect(row("on", { plugin: "absent" })).toBe(
      "MCPの設定1行は追加済みです。プラグインが未インストールです。 | 接続済み | インストール#b-pl-codex | 解除#b-dc-codex",
    );
    expect(row("on", { plugin: "absent", failed: "plugin" })).toBe(
      "!プラグインをインストールできませんでした。MCPの設定は追加済みです。 | 接続済み | インストール#b-pl-codex | 解除#b-dc-codex",
    );
    expect(row("off", { plugin: "installed" })).toBe(
      "MCPの設定はなく、CPersona+のプラグインのみインストール済みです。 | 未接続 | 接続#b-cn-codex* | 解除#b-dc-codex",
    );
    const stays =
      "!プラグインを削除できませんでした。再試行すると成功する場合があります。";
    expect(
      row("on", { plugin: "installed", failed: "plugin", asked: "off" }),
    ).toBe(`${stays} | 接続済み | 解除#b-dc-codex`);
    expect(
      drawn("codex", { state: "pending" }, false, {
        blocked: null,
        plugin: "unapproved",
        failed: "plugin",
        asked: "off",
      }),
    ).toBe(`${stays} | 承認待ち | 手順を表示#b-help | 解除#b-dc-codex`);
    // Nothing is offered where nothing may be changed.
    expect(
      drawn("code", { state: "on" }, false, {
        blocked: "unsupported",
        plugin: "absent",
      }),
    ).toBe("このOSでは接続機能に非対応です。 | 接続済み | 解除#b-dc-code-");
  });

  it("tells a removal that stopped after the plugin was gone as no failed install", () => {
    expect(
      drawn("code", { state: "on" }, false, {
        blocked: null,
        plugin: "absent",
        failed: "plugin",
        asked: "off",
      }),
    ).toBe(
      "!設定を変更できませんでした。再試行すると成功する場合があります。 | 接続済み | インストール#b-pl-code | 解除#b-dc-code",
    );
  });

  it("names the file that keeps the plugin from being removed", () => {
    expect(
      drawn("code", { state: "on" }, false, {
        blocked: null,
        plugin: null,
        failed: "plugin_settings",
        asked: "off",
      }),
    ).toBe(
      "!設定ファイル(~/.claude/settings.json)を読み取れないため、変更しませんでした。 | 接続済み | 解除#b-dc-code",
    );
  });

  it("offers to remove a plugin left alone whatever is in the way of connecting", () => {
    const row = (blocked: Reason) =>
      drawn("code", { state: "off" }, false, { blocked, plugin: "installed" });
    const alone = "CPersona+のプラグインはインストール済みです。";
    expect(row("other_install")).toBe(
      `CPersona+以外でインストールされたCPersonaが設定済みです。${alone} | 未接続 | 接続#b-cn-code- | 解除#b-dc-code`,
    );
    for (const blocked of [
      "store_settings",
      "not_set_up",
      "unreadable",
    ] as const)
      expect(row(blocked)).toContain(
        `${alone} | 未接続 | 接続#b-cn-code- | ${blocked === "store_settings" ? "記録先を変更#b-st-code | " : ""}解除#b-dc-code`,
      );
    // Nothing is changed on such a system.
    expect(row("unsupported")).toMatch(/ \| 解除#b-dc-code-$/);
    // Without the plugin there is nothing to remove.
    expect(
      drawn("code", { state: "off" }, false, {
        blocked: "other_install",
        plugin: "absent",
      }),
    ).toBe(
      "CPersona+以外でインストールされたCPersonaが設定済みです。 | 未接続 | 接続#b-cn-code-",
    );
  });

  it("says that the other plugin will be removed beside what went wrong, too", () => {
    const row = (state: "on" | "off", failed: Reason) =>
      drawn("code", { state }, false, {
        blocked: null,
        plugin: "other",
        failed,
        asked: "on",
      });
    expect(row("on", "plugin")).toBe(
      "!プラグインをインストールできませんでした。MCPの設定は追加済みです。別の配布元のCPersonaプラグインがインストール済みです。「プラグイン切り替え」で削除し、CPersona+のプラグインをインストールします。 | 接続済み | プラグイン切り替え#b-pl-code | 解除#b-dc-code",
    );
    expect(row("off", "failed")).toBe(
      "!設定を変更できませんでした。再試行すると成功する場合があります。MCPの設定1行とプラグインをインストールします。別の配布元からインストールされたCPersonaのプラグインは削除されます。 | 未接続 | 接続#b-cn-code*",
    );
  });

  it("offers no connecting where it is blocked, and says why", () => {
    const row = (blocked: Reason) =>
      drawn("cursor", { state: "off" }, false, { blocked });
    expect(row("other_install")).toBe(
      "CPersona+以外でインストールされたCPersonaが設定済みです。 | 未接続 | 接続#b-cn-cursor-",
    );
    expect(row("not_set_up")).toBe(
      "CPersona+の初回セットアップが完了していません。 | 未接続 | 接続#b-cn-cursor-",
    );
    expect(row("store_settings")).toBe(
      "別のAIアプリまたは動作中のサービスが追加設定(埋め込みの設定など)を付けて同じ記録先を使用しているため、接続できません。設定が一致しない接続はCPersonaに拒否されます。「記録先を変更」で別の記録先を選択すると接続できます。 | 未接続 | 接続#b-cn-cursor- | 記録先を変更#b-st-cursor",
    );
    expect(row("store_settings_last")).toBe(
      "この記録先は前回、追加設定(埋め込みの設定など)付きで使用されました。設定が一致しない接続はCPersonaに拒否される場合があるため、接続できません。「記録先を変更」で別の記録先を選択すると接続できます。 | 未接続 | 接続#b-cn-cursor- | 記録先を変更#b-st-cursor",
    );
    expect(row("unsupported")).toBe(
      "このOSでは接続機能に非対応です。 | 未接続 | 接続#b-cn-cursor-",
    );
    // A file that cannot be read is something wrong, so that one is a warning.
    expect(row("unreadable")).toBe(
      "!設定ファイルを読み取れません。 | 未接続 | 接続#b-cn-cursor-",
    );
    expect(
      drawn("cursor", { state: "on" }, false, { blocked: "unsupported" }),
    ).toBe("このOSでは接続機能に非対応です。 | 接続済み | 解除#b-dc-cursor-");
  });

  it("warns of a change that did not happen, and offers it again", () => {
    const row = (state: "on" | "off", failed: Reason) =>
      drawn("codex", { state }, false, { blocked: null, failed });
    expect(row("off", "no_command")).toBe(
      "!Codexの設定用コマンドが見つかりません。設定は変更されていません。 | 未接続 | 接続#b-cn-codex*",
    );
    expect(row("off", "no_copy")).toBe(
      "!設定ファイルのバックアップを作成できませんでした。設定は変更されていません。 | 未接続 | 接続#b-cn-codex*",
    );
    for (const reason of ["failed", "changed", "busy"] as const)
      expect(row("on", reason)).toBe(
        "!設定を変更できませんでした。再試行すると成功する場合があります。 | 接続済み | 解除#b-dc-codex",
      );
    // What holds now is said rather than what went wrong before.
    expect(
      drawn("codex", { state: "off" }, false, {
        blocked: "other_install",
        failed: "failed",
      }),
    ).toBe(
      "CPersona+以外でインストールされたCPersonaが設定済みです。 | 未接続 | 接続#b-cn-codex-",
    );
  });
});

describe("an entry of another install", () => {
  const THERE = "CPersona+以外でインストールされたCPersonaが設定済みです。";
  const row = (note: Partial<Note>) =>
    drawn("cursor", { state: "off" }, false, {
      blocked: "other_install",
      switchBlocked: null,
      ...note,
    });

  it("can be switched, in place of connecting beside it", () => {
    expect(row({})).toBe(
      `${THERE}CPersona+に付属するCPersonaに切り替えられます。 | 未接続 | 切り替え#b-sw-cursor*`,
    );
    // While the app works out what that does, and once it is shown below the row.
    expect(row({ plan: "asking" })).toMatch(/ \| 確認中$/);
    expect(row({ plan: PLAN })).toMatch(/ \| 未接続$/);
  });

  it("is offered for such an entry alone", () => {
    expect(row({ blocked: null })).toBe(
      "MCPの設定を1行追加します。 | 未接続 | 接続#b-cn-cursor*",
    );
    expect(row({ blocked: "not_set_up" })).toMatch(/ \| 接続#b-cn-cursor-$/);
  });

  it("says why it cannot be, and offers neither", () => {
    const why = (switchBlocked: Reason) => {
      const [said, ...rest] = row({ switchBlocked }).split(" | ");
      expect(rest).toEqual(["未接続", "接続#b-cn-cursor-"]);
      expect(said.startsWith(THERE)).toBe(true);
      return said.slice(THERE.length);
    };
    const said = (
      [
        "remote",
        "not_told",
        "newer",
        "folder_only",
        "store_settings",
        "store_settings_last",
        "not_set_up",
        "turned_off",
      ] as const
    ).map(why);
    expect(new Set(said).size).toBe(8);
    expect(said.every((s) => s.endsWith("。"))).toBe(true);
    expect(said[4]).toBe(
      "同じ記録先が別の設定でも使用されているため切り替えられません。切り替えるとCPersonaが一方の接続を拒否します。",
    );
    // The entry is another app's, whose servers this one takes: that row says more.
    expect(why("other_install")).toBe("");
  });

  it("says why a switch did not happen, and offers it again", () => {
    for (const failed of [
      "unversioned",
      "newer",
      "changed",
      "no_copy",
    ] as const)
      expect(row({ failed })).toMatch(
        /^!.+。 \| 未接続 \| 切り替え#b-sw-cursor\*$/,
      );
    expect(row({ failed: "unversioned" })).toContain(
      "バージョンを確認できない",
    );
    // Once it cannot be switched any more, that is what counts.
    expect(row({ failed: "changed", switchBlocked: "newer" })).toMatch(
      /^CPersona\+以外で/,
    );
  });

  it("can be put back once switched, until the file changed", () => {
    const on = (undo: Note["undo"], more: Partial<Note> = {}) =>
      drawn("cursor", { state: "on" }, false, { blocked: null, undo, ...more });
    const DONE = "CPersona+に付属するCPersonaに切り替え済みです。";
    // What it was switched from may be older than what has used the store since.
    expect(on("ready")).toBe(
      `${DONE}「元に戻す」で前のCPersonaに戻せます。前のバージョンによっては記録先を正しく読み取れない場合があります。 | 接続済み | 元に戻す#b-un-cursor | 解除#b-dc-cursor`,
    );
    expect(on("changed")).toBe(
      `${DONE}切り替え後に設定ファイルが変更されたため、元の設定には戻せません。 | 接続済み | 解除#b-dc-cursor`,
    );
    expect(on("ready", { blocked: "unsupported" })).toBe(
      "このOSでは接続機能に非対応です。 | 接続済み | 解除#b-dc-cursor-",
    );
    expect(on(null)).toMatch(/^MCPの設定を1行追加済みです。/);
  });

  it("is still offered, or said to be there, beside the MCP line", () => {
    const beside = (more: Partial<Note>) =>
      drawn("cursor", { state: "on" }, false, {
        blocked: null,
        other: true,
        switchBlocked: null,
        ...more,
      });
    const LINE = "MCPの設定を1行追加済みです。";
    const REST =
      "CPersona+以外でインストールされたCPersonaの設定も残っています。";
    expect(beside({})).toBe(
      `${LINE}${REST} | 接続済み | 切り替え#b-sw-cursor* | 解除#b-dc-cursor`,
    );
    expect(beside({ undo: "ready" })).toMatch(
      /切り替え済みです。.+も残っています。 \| 接続済み \| 切り替え#b-sw-cursor\* \| 元に戻す#b-un-cursor \| 解除#b-dc-cursor$/,
    );
    // Why it cannot be, with nothing to press for it.
    expect(beside({ switchBlocked: "folder_only" })).toBe(
      `${LINE}${REST}特定のフォルダーでのみ有効な設定のため、切り替えの対象外です。 | 接続済み | 解除#b-dc-cursor`,
    );
    expect(beside({ blocked: "unsupported" })).not.toContain("b-sw-cursor");
    // Nothing of another install is there.
    expect(beside({ other: false })).toBe(
      `${LINE} | 接続済み | 解除#b-dc-cursor`,
    );
    expect(beside({ plan: "asking" })).toMatch(/ \| 確認中$/);
    expect(beside({ plan: PLAN })).toMatch(/ \| 接続済み$/);
    expect(beside({ failed: "unversioned" })).toMatch(
      /^!.+バージョンを確認できない.+ \| 切り替え#b-sw-cursor\* \| 解除#b-dc-cursor$/,
    );
  });

  it("tells of the plugin too, once switched", () => {
    const code = (more: Partial<Note>) =>
      drawn("code", { state: "on" }, false, {
        blocked: null,
        undo: "ready",
        ...more,
      });
    expect(code({ plugin: "absent" })).toMatch(
      /切り替え済みです。.+プラグインが未インストールです。.+「元に戻す」は使用できなくなります。 \| 接続済み \| 元に戻す#b-un-code \| インストール#b-pl-code \| 解除#b-dc-code$/,
    );
    expect(code({ plugin: "other" })).toMatch(
      /切り替え済みです。.+「プラグイン切り替え」で削除し、.+ \| プラグイン切り替え#b-pl-code \| 解除#b-dc-code$/,
    );
    // With no way back there is none to lose.
    expect(code({ plugin: "absent", undo: "changed" })).not.toContain(
      "使用できなくなります",
    );
    expect(code({ plugin: "installed", undo: "changed" })).not.toContain(
      "プラグイン",
    );
  });

  it("is switched where only the app's plugin was left, which can be removed", () => {
    const left: Note = {
      blocked: "other_install",
      switchBlocked: null,
      plugin: "installed",
    };
    expect(drawn("code", { state: "off" }, false, left)).toBe(
      `${THERE}CPersona+に付属するCPersonaに切り替えられます。CPersona+のプラグインはインストール済みです。 | 未接続 | 切り替え#b-sw-code* | 解除#b-dc-code`,
    );
  });

  it("says before connecting when that begins another store", () => {
    const row = (state: "off" | "on") =>
      drawn("cursor", { state }, false, { blocked: null, newStore: true });
    expect(row("off")).toBe(
      "MCPの設定を1行追加します。既存の記録先は追加の設定を付けて使用されていたため、接続すると新規の記録先が使用されます。既存の記録先は削除されません。 | 未接続 | 接続#b-cn-cursor*",
    );
    expect(row("on")).not.toContain("新規の記録先");
  });

  it("says that a way back that has gone cannot be tried again", () => {
    const failed = (asked: Way) =>
      drawn("cursor", { state: "on" }, false, {
        blocked: null,
        undo: "changed",
        failed: "changed",
        asked,
      });
    expect(failed("undo")).toBe(
      "!切り替え後に設定ファイルが変更されたため、元の設定には戻せません。 | 接続済み | 解除#b-dc-cursor",
    );
    expect(failed("off")).toContain("再試行すると");
  });

  it("is told of and can be switched while Codex waits for the approval", () => {
    const codex = (more: Partial<Note>) =>
      drawn("codex", { state: "pending" }, false, {
        blocked: null,
        plugin: "unapproved",
        other: true,
        ...more,
      });
    expect(codex({ switchBlocked: null })).toMatch(
      /^!.*承認.*設定も残っています。 \| 承認待ち \| 手順を表示#b-help \| 切り替え#b-sw-codex\* \| 解除#b-dc-codex$/,
    );
    expect(codex({ switchBlocked: "folder_only" })).toMatch(
      /特定のフォルダー.+ \| 承認待ち \| 手順を表示#b-help \| 解除#b-dc-codex$/,
    );
    // Once it is known what the switch does, the buttons are below that.
    expect(codex({ switchBlocked: null, plan: "asking" })).toMatch(
      / \| 確認中$/,
    );
  });

  it("is still told of while the plugin beside it is removed", () => {
    expect(
      drawn("code", { state: "busy", dir: "off", from: "off" }, false, {
        blocked: "other_install",
        plugin: "installed",
      }),
    ).toBe(`${THERE} | 処理中`);
  });

  it("while it is switched or put back, shows the text of the state it leaves", () => {
    expect(drawn("cursor", { state: "busy", dir: "switch" })).toBe(
      `${THERE} | 処理中`,
    );
    expect(drawn("cursor", { state: "busy", dir: "undo" })).toBe(
      "CPersona+に付属するCPersonaに切り替え済みです。 | 処理中",
    );
    expect(connected({ state: "busy", dir: "switch" })).toBe(false);
    expect(connected({ state: "busy", dir: "undo" })).toBe(true);
    // One beside the MCP line: the row stays connected.
    const beside: Conn = { state: "busy", dir: "switch", from: "on" };
    expect(connected(beside)).toBe(true);
    expect(drawn("cursor", beside)).toBe(
      "MCPの設定を1行追加済みです。 | 処理中",
    );
    for (const dir of ["switch", "off"] as const)
      expect(
        drawn("cursor", { state: "busy", dir, from: "on" }, false, {
          blocked: null,
          undo: "ready",
        }),
      ).toBe("CPersona+に付属するCPersonaに切り替え済みです。 | 処理中");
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
      "そのまま残る設定: EMBEDDING_API_KEY、timeout",
    ]);
    expect(lines({ keeps: [] })[4]).toBe("そのまま残る設定: なし");
    expect(lines({ starts: "checkout" })[1]).toBe(
      "現在のCPersona: 2.6.7(ソースコードから起動)",
    );
  });
});

describe("othersText", () => {
  it("names the AI apps that stay on another install, and says to switch them", () => {
    expect(othersText(PLAN)).toBe(null);
    const said = othersText({ ...PLAN, others: ["grok", "code"] });
    expect(said).toMatch(
      /^同じ記録先を使用する別の設定\(Claude Code、Grok Build\)は/,
    );
    expect(said).toMatch(/あわせて切り替えることを推奨します。$/);
  });
});

describe("an app that may load CPersona through another's settings", () => {
  const through = (state: "on" | "off", note: Partial<Note> = {}) =>
    drawn("grok", { state }, false, {
      blocked: null,
      through: "code",
      ...note,
    });

  it("says so while it is not connected itself, and may still be connected", () => {
    expect(through("off")).toBe(
      "未接続でも、Claude Codeの設定を読み込んでCPersonaを使用できる場合があります。 | 未接続 | 接続#b-cn-grok*",
    );
    expect(through("off", { through: "cursor" })).toMatch(
      /^未接続でも、Cursorの設定を読み込んでCPersonaを使用できる場合があります。 /,
    );
    expect(through("on")).toBe(
      "MCPの設定を1行追加済みです。 | 接続済み | 解除#b-dc-grok",
    );
  });

  it("says first why it is blocked, or what went wrong", () => {
    expect(through("off", { blocked: "not_set_up" })).toBe(
      "CPersona+の初回セットアップが完了していません。 | 未接続 | 接続#b-cn-grok-",
    );
    expect(through("off", { failed: "failed" })).toBe(
      "!設定を変更できませんでした。再試行すると成功する場合があります。 | 未接続 | 接続#b-cn-grok*",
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
    "CPersona+でインストールしたCPersonaが正常に起動しません。左メニューの「セットアップ」で修復できます。";
  const row = (state: "off" | "on", note: Note) =>
    drawn("cursor", { state }, false, stalled({ state }, note));

  it("is not given to an AI app, by connecting or by a switch", () => {
    expect(row("off", { blocked: null })).toBe(
      `${SAID} | 未接続 | 接続#b-cn-cursor-`,
    );
    const other = { blocked: "other_install" as const, switchBlocked: null };
    expect(row("off", other)).toBe(
      `CPersona+以外でインストールされたCPersonaが設定済みです。${SAID} | 未接続 | 接続#b-cn-cursor-`,
    );
  });

  it("leaves what is in the way already, and lets a connection be removed", () => {
    expect(row("off", { blocked: "unreadable" })).toContain(
      "設定ファイルを読み取れません。",
    );
    expect(row("on", { blocked: null, undo: "ready" })).toMatch(
      /^CPersona\+に付属するCPersonaに切り替え済みです。.+接続済み \| 元に戻す#b-un-cursor \| 解除#b-dc-cursor$/,
    );
  });
});
