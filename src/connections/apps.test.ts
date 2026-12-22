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
  type Reason,
  removable,
  rowView,
  stateOf,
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
  through: null,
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
      "!フックが承認待ちです。Codexで/hooksを開いて承認してください。 | 承認待ち | 手順を隠す#b-help | 解除#b-dc-codex",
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

  it("speaks of the one MCP line alone, as no plugin is installed", () => {
    for (const app of APPS) {
      expect(drawn(app.id, { state: "on" })).toBe(
        `MCPの設定を1行追加済みです。 | 接続済み | 解除#b-dc-${app.id}`,
      );
      expect(drawn(app.id, { state: "off" })).toBe(
        `MCPの設定を1行追加します。 | 未接続 | 接続#b-cn-${app.id}*`,
      );
    }
  });

  it("offers no connecting where it is blocked, and says why", () => {
    const row = (blocked: Reason) =>
      drawn("cursor", { state: "off" }, false, { blocked });
    expect(row("other_install")).toBe(
      "別の方法でインストールされたCPersonaが設定されているため、接続できません。 | 未接続 | 接続#b-cn-cursor-",
    );
    expect(row("not_set_up")).toBe(
      "CPersonaのセットアップが完了していないため、接続できません。 | 未接続 | 接続#b-cn-cursor-",
    );
    expect(row("store_settings")).toBe(
      "ほかのAIアプリが同じ記録先を異なる設定で使用しているため、接続できません。 | 未接続 | 接続#b-cn-cursor-",
    );
    expect(row("unsupported")).toBe(
      "このOSでの接続にはまだ対応していません。 | 未接続 | 接続#b-cn-cursor-",
    );
    // A file that cannot be read is something wrong, so that one is a warning.
    expect(row("unreadable")).toBe(
      "!設定ファイルを読み取れないため、接続できません。 | 未接続 | 接続#b-cn-cursor-",
    );
    expect(
      drawn("cursor", { state: "on" }, false, { blocked: "unsupported" }),
    ).toBe(
      "このOSでの接続にはまだ対応していません。 | 接続済み | 解除#b-dc-cursor-",
    );
  });

  it("warns of a change that did not happen, and offers it again", () => {
    const row = (state: "on" | "off", failed: Reason) =>
      drawn("codex", { state }, false, { blocked: null, failed });
    expect(row("off", "no_command")).toBe(
      "!Codexのコマンドが見つからないため、設定を変更できませんでした。 | 未接続 | 接続#b-cn-codex*",
    );
    expect(row("off", "no_copy")).toBe(
      "!設定のバックアップを作成できないため、設定を変更しませんでした。 | 未接続 | 接続#b-cn-codex*",
    );
    for (const reason of ["failed", "changed", "busy"] as const)
      expect(row("on", reason)).toBe(
        "!設定を変更できませんでした。もう一度お試しください。 | 接続済み | 解除#b-dc-codex",
      );
    // What holds now is said rather than what went wrong before.
    expect(
      drawn("codex", { state: "off" }, false, {
        blocked: "other_install",
        failed: "failed",
      }),
    ).toBe(
      "別の方法でインストールされたCPersonaが設定されているため、接続できません。 | 未接続 | 接続#b-cn-codex-",
    );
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
      "Claude Codeの設定からCPersonaを読み込む場合があります。 | 未接続 | 接続#b-cn-grok*",
    );
    expect(through("off", { through: "cursor" })).toMatch(
      /^Cursorの設定からCPersonaを読み込む場合があります。 /,
    );
    expect(through("on")).toBe(
      "MCPの設定を1行追加済みです。 | 接続済み | 解除#b-dc-grok",
    );
  });

  it("says first why it is blocked, or what went wrong", () => {
    expect(through("off", { blocked: "not_set_up" })).toBe(
      "CPersonaのセットアップが完了していないため、接続できません。 | 未接続 | 接続#b-cn-grok-",
    );
    expect(through("off", { failed: "failed" })).toBe(
      "!設定を変更できませんでした。もう一度お試しください。 | 未接続 | 接続#b-cn-grok*",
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
    const hooked = { ...byId("codex"), hook: true };
    expect(stateOf(hooked, found("codex", { ours: true }))).toEqual({
      state: "pending",
    });
    // Codex gets no hooks now, so it has nothing to wait for.
    expect(stateOf(byId("codex"), found("codex", { ours: true }))).toEqual({
      state: "on",
    });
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
