import { describe, expect, it } from "vitest";
import {
  APPS,
  type AppStatus,
  type Conn,
  connected,
  connsOf,
  counts,
  listed,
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
  ...more,
});

/** A row as the prototype's DOM reads: description (with "!" when a warning),
 * status, and each button as label#id with "*" for primary and "-" for disabled. */
function drawn(id: string, c: Conn, help = false): string {
  const v = rowView(byId(id), c, help);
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
      "MCPの設定1行とプラグインをインストール済みです。 | 接続済み | 解除#b-dc-code",
      "!フックが承認待ちです。Codexで/hooksを開いて承認してください。 | 承認待ち | 手順を表示#b-help | 解除#b-dc-codex",
      "MCPの設定を1行追加済みです。 | 接続済み | 解除#b-dc-desktop",
      "MCPの設定を1行追加します。 | 未接続 | 接続#b-cn-cursor*",
      "MCPの設定1行とプラグインをインストールします。 | 未接続 | 接続#b-cn-agy*",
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
      "MCPの設定1行とプラグインをインストール済みです。 | 処理中",
    );
    expect(drawn("cursor", { state: "busy", dir: "on" })).toBe(
      "MCPの設定を1行追加します。 | 処理中",
    );
  });

  it("gives Antigravity its own connected text", () => {
    expect(drawn("agy", { state: "on" })).toBe(
      "発言時および会話圧縮後に動作するフックはありません。 | 接続済み | 解除#b-dc-agy",
    );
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
    expect(stateOf(byId("codex"), found("codex", { ours: true }))).toEqual({
      state: "pending",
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
