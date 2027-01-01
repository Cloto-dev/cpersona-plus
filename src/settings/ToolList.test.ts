import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiGet } from "../api";
import { Settings } from "./Settings";
import { useToolList } from "./ToolList";
import { drawRow } from "./testRow";
import type { Instructions, ToolSurface } from "./toolSurface";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  apiGet: vi.fn(),
}));
const platform = vi.hoisted(() => ({ inApp: true, onMac: true }));
vi.mock("../platform", () => platform);
const page = vi.hoisted(() => ({ shown: true }));
vi.mock("../useShown", () => ({ useShown: () => page.shown }));

const NAME = "ツールの一覧を短縮";
const NAMES = "AIアプリの指示ファイルに短い一覧にないツール名があります";
const NEXT = "AIアプリの次のセッションから反映されます";
const FAILED = { said: "設定の変更に失敗しました", alert: true };
/** What the panel says of the short list, and of the files that were looked at. */
const CALLS =
  "短い一覧にないツールは名前で呼び出せません。read_ops、write_ops、destructive_opsの呼び出しに変更してください。";
const ABOUT = "プロジェクト別の指示ファイルは確認していません。";
const FOUND = `指示ファイルに、短い一覧にないツール名と同じ語が見つかりましたClaude Code: recall${CALLS}${ABOUT}`;
const by = (
  surface: "default" | "full",
  store_choice: ToolSurface["store_choice"],
): ToolSurface => ({
  surface,
  decided_by: store_choice ? "store_choice" : "store_age",
  store_choice,
});

/** What the service answers for the list; null when it does not. */
let list: ToolSurface | null;
let found: Instructions[];
/** How a look at the AI apps' instructions is answered. */
let check: () => Promise<Instructions[]>;
/** The store the service answers for. */
let store: string;
/** What was sent as the store's choice. */
let sent: unknown[];
/** How a choice is answered. */
let choose: (choice: unknown) => Promise<unknown>;

beforeEach(() => {
  list = by("full", null);
  found = [{ id: "code", state: "nothing" }];
  check = async () => found;
  store = "/s.db";
  sent = [];
  page.shown = true;
  platform.inApp = true;
  choose = async (choice) => {
    list = by(choice === "default" ? "default" : "full", choice as never);
    return list;
  };
  vi.mocked(apiGet).mockImplementation((async (route: string) => {
    if (route === "instance") return { store };
    if (!list) throw { kind: "unreachable", message: "" };
    return list;
  }) as typeof apiGet);
  vi.mocked(invoke).mockImplementation((async (
    command: string,
    said: { store: string; route: string; choice: unknown },
  ) => {
    if (command === "tool_surface_instructions") return check();
    // The other groups' rows are not looked at here.
    if (command !== "store_choose") return Promise.reject(null);
    expect([said.store, said.route]).toEqual(["/s.db", "tool-surface"]);
    sent.push(said.choice);
    return choose(said.choice);
  }) as typeof invoke);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const named: Instructions[] = [
  { id: "code", state: "named", names: ["recall"] },
];

/** Has the next look at the instructions wait; ends it with nothing found. */
function heldCheck() {
  let end: (found: Instructions[]) => void = () => {};
  check = () =>
    new Promise((resolve) => {
      end = resolve;
    });
  return () => act(async () => end([{ id: "code", state: "nothing" }]));
}

it("changes at the press where nothing was found, and says from when it holds", async () => {
  const row = await drawRow(useToolList);
  expect([row.text(), row.ids()]).toEqual([NAME, ["sw-tools"]]);
  await row.press("sw-tools");
  expect(sent).toEqual(["default"]);
  expect(row.text()).toBe(`${NAME}${NEXT}…`);
  // The store has a choice of its own now, which can be taken back.
  expect(row.ids()).toEqual(["b-tools-reset-more", "sw-tools"]);

  // Once the window was closed it is no news.
  page.shown = false;
  await row.draw();
  page.shown = true;
  await row.draw();
  expect(row.text()).toBe(`${NAME}…`);
});

it("asks first where an AI app's instructions name a tool of the long list", async () => {
  found = named;
  const row = await drawRow(useToolList);
  await row.press("sw-tools");
  expect(sent).toEqual([]);
  const panel = `${FOUND}キャンセル短い一覧に変更`;
  expect(row.text()).toBe(`${NAME}${panel}`);
  // The switch it came from cannot be pressed now, so the keyboard goes on in the panel.
  expect(row.focused()).toBe(panel);
  expect(row.ids()).toEqual(["sw-tools-", "b-tools-back", "b-tools-on"]);
  await row.press("b-tools-back", true);
  expect([sent, row.text()]).toEqual([[], NAME]);
  // The panel goes with its button, and the keyboard back to the row.
  expect(row.focused()).toBe(NAME);

  await row.press("sw-tools");
  await row.press("b-tools-on");
  expect(sent).toEqual(["default"]);
  expect(row.warned()).toEqual([{ said: NAMES, alert: false }]);
});

it("leaves the keyboard on the switch, or gives it back once the question is answered", async () => {
  const row = await drawRow(useToolList);
  const on = () => (document.activeElement as Element | null)?.id;
  await row.press("sw-tools", true);
  expect([sent, on()]).toEqual([["default"], "sw-tools"]);
  await row.press("sw-tools", true);
  found = named;
  for (const [button, ids] of [
    ["b-tools-back", ["b-tools-reset-more", "sw-tools"]],
    ["b-tools-on", ["b-tools-said", "b-tools-reset-more", "sw-tools"]],
  ] as const) {
    await row.press("sw-tools", true);
    expect(on()).not.toBe("sw-tools");
    await row.press(button, true);
    expect([row.ids(), on()]).toEqual([ids, "sw-tools"]);
  }
  expect(sent).toEqual(["default", "full", "default"]);
});

it("shows what was found at a press while the short list is in use", async () => {
  list = by("default", "default");
  found = named;
  const row = await drawRow(useToolList);
  const closed = `${NAME}${NAMES}詳細…`;
  const isClosed = () =>
    expect([row.text(), row.expanded("b-tools-said")]).toEqual([
      closed,
      "false",
    ]);
  isClosed();
  await row.press("b-tools-said");
  expect(row.text()).toBe(`${closed}${FOUND}`);
  expect(row.expanded("b-tools-said")).toBe("true");
  // It asks nothing, and leaves the keyboard on the button.
  expect(row.ids()).toEqual(["b-tools-said", "b-tools-reset-more", "sw-tools"]);
  expect(row.focused()).toBeNull();
  await row.press("b-tools-said");
  isClosed();

  // It is closed when the window opens again,
  await row.press("b-tools-said");
  page.shown = false;
  await row.draw();
  page.shown = true;
  await row.draw();
  isClosed();

  // and after a change. Back on the long list nothing is wrong any more.
  await row.press("b-tools-said");
  await row.press("sw-tools");
  expect([sent, row.text()]).toEqual([["full"], `${NAME}${NEXT}…`]);
  await row.press("sw-tools");
  await row.press("b-tools-on");
  expect(sent).toEqual(["full", "default"]);
  isClosed();

  // A change that failed is no matter of what was found.
  choose = () => Promise.reject({ kind: "unreachable", message: "gone" });
  await row.press("sw-tools");
  expect(row.warned()).toEqual([FAILED]);
  expect(row.ids()).toEqual(["b-tools-reset-more", "sw-tools"]);
});

it("says that the instructions could not be looked at while the short list is in use", async () => {
  list = by("default", null);
  const panels = [
    [
      () => Promise.reject({ kind: "http", status: 503, message: "stopping" }),
      "指示ファイルを確認できませんでした",
      `エラー内容: stopping${CALLS}`,
    ],
    [
      async () => [{ id: "codex", state: "unreadable" } as const],
      "一部の指示ファイルの読み取りに失敗しました",
      `Codex: 読み取り不可${CALLS}${ABOUT}`,
    ],
  ] as const;
  for (const [answer, line, more] of panels) {
    check = answer as typeof check;
    const row = await drawRow(useToolList);
    expect(row.text()).toBe(`${NAME}${line}詳細`);
    expect(row.warned()).toEqual([{ said: line, alert: false }]);
    await row.press("b-tools-said");
    expect(row.text()).toBe(`${NAME}${line}詳細${line}${more}`);
  }
});

it("shows nothing of an earlier check in a new pick, and offers no other change beside it", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  list = by("full", "full");
  found = named;
  const row = await drawRow(useToolList);
  await row.press("sw-tools");
  await row.press("b-tools-back");
  const end = heldCheck();
  await row.press("sw-tools");
  expect(row.text()).toBe(`${NAME}…`);
  await act(async () => vi.advanceTimersByTime(500));
  const panel = "指示ファイルを確認中…キャンセル短い一覧に変更";
  expect(row.text()).toBe(`${NAME}…${panel}`);

  // Neither while the pick is open, nor while the change is made.
  await row.press("b-tools-reset-more");
  const waits = ["b-tools-reset-more", "b-tools-reset-", "sw-tools-"];
  expect(row.ids()).toEqual([...waits, "b-tools-back", "b-tools-on"]);
  choose = () => new Promise(() => {});
  await end();
  expect([sent, row.ids()]).toEqual([["default"], waits]);
});

it("takes a pick back when the window closes or the row is left", async () => {
  for (const how of ["closes", "is left"]) {
    page.shown = true;
    const end = heldCheck();
    const row = await drawRow(useToolList);
    await row.press("sw-tools");
    expect(row.ids(), how).toEqual(["sw-tools-"]);
    if (how === "is left") await row.leave();
    else {
      page.shown = false;
      await row.draw();
      expect(row.ids()).toEqual(["sw-tools"]);
    }
    // Nothing was found, which would send a pick that is still open.
    await end();
    expect(sent, how).toEqual([]);
  }
});

it("takes the store's own choice back from its menu", async () => {
  list = by("full", "full");
  found = named;
  const row = await drawRow(useToolList);
  await row.press("b-tools-reset-more");
  await row.press("b-tools-reset");
  // The store's age can decide for the short list, so this is asked too.
  expect(sent).toEqual([]);
  expect(row.text()).toBe(`${NAME}…${FOUND}キャンセル初期設定に戻す`);
  await row.press("b-tools-on");
  expect(sent).toEqual([null]);
  // The list is the same one, so there is nothing for an AI app to wait for.
  expect(row.text()).toBe(NAME);
});

it("says that a change failed, and not where it did take hold", async () => {
  const row = await drawRow(useToolList);
  choose = () => Promise.reject({ kind: "unreachable", message: "gone" });
  await row.press("sw-tools");
  expect(row.warned()).toEqual([FAILED]);
  // Nor beside the question that the next press asks first.
  found = named;
  await row.press("sw-tools");
  expect(row.warned()).toEqual([]);
  await row.press("b-tools-back");
  found = [{ id: "code", state: "nothing" }];
  choose = async () => {
    list = by("default", "default");
    throw { kind: "unreachable", message: "gone" };
  };
  await row.press("sw-tools");
  expect([row.warned(), row.text()]).toEqual([[], `${NAME}${NEXT}…`]);

  // The list that is read then can be another store's, whose choice says nothing of it.
  list = by("full", null);
  const other = await drawRow(useToolList);
  choose = async () => {
    list = by("default", "default");
    store = "/other.db";
    throw { kind: "unreachable", message: "gone" };
  };
  await other.press("sw-tools");
  expect(other.warned()).toEqual([FAILED]);
});

it("cannot be changed where the environment decided", async () => {
  list = { surface: "full", decided_by: "server", store_choice: "default" };
  const row = await drawRow(useToolList);
  expect(row.text()).toBe(
    `${NAME}環境変数CPERSONA_TOOL_SURFACEで指定済みのため変更できません`,
  );
  expect(row.ids()).toEqual(["sw-tools-"]);

  // Where what was found takes the line, the panel says it.
  list = { surface: "default", decided_by: "connection", store_choice: null };
  found = named;
  const both = await drawRow(useToolList);
  expect(both.ids()).toEqual(["b-tools-said", "sw-tools-"]);
  await both.press("b-tools-said");
  expect(both.text()).toBe(
    `${NAME}${NAMES}詳細${FOUND}環境変数CPERSONA_TOOL_SURFACEで指定済みのため変更できません。`,
  );
});

it("says that the list could not be read, and reads it again at the press", async () => {
  const lost = "ツールの一覧の状態の取得に失敗しました";
  const refusals: [object, string][] = [
    [{ kind: "http", status: 500, message: "" }, lost],
    [{ kind: "unreachable", message: "" }, "CPersonaサービスに接続できません"],
  ];
  const answers = vi.mocked(apiGet).getMockImplementation() as typeof apiGet;
  for (const [why, said] of refusals) {
    vi.mocked(apiGet).mockRejectedValue(why);
    const row = await drawRow(useToolList);
    expect([row.text(), row.ids()]).toEqual([
      `${NAME}${said}再読み込み`,
      ["b-tools-again"],
    ]);
    // Still not there.
    await row.press("b-tools-again");
    expect(row.text()).toBe(`${NAME}${said}再読み込み`);
    // Until the answer it says that it asks.
    let refuse: (why: object) => void = () => {};
    vi.mocked(apiGet).mockReturnValue(
      new Promise((_, no) => {
        refuse = no;
      }),
    );
    await row.press("b-tools-again", true);
    expect([row.text(), row.ids(), row.warned()]).toEqual([
      `${NAME}確認中…再読み込み`,
      ["b-tools-again-"],
      [],
    ]);
    await act(async () => refuse(why));
    expect(row.focused()).toBe("再読み込み");
    vi.mocked(apiGet).mockImplementation(answers);
    await row.press("b-tools-again");
    expect([row.text(), row.ids()]).toEqual([NAME, ["sw-tools"]]);
    expect(row.focused()).toBe(NAME);
    await row.leave();
    // Before the first setup there need not be a service.
    vi.mocked(apiGet).mockRejectedValue(why);
    const unset = await drawRow(() => useToolList(true));
    expect(unset.text()).toBe("");
    await unset.leave();
  }
});

it("has no row where the service has no such choice, or one the app does not know", async () => {
  const old = { kind: "http", status: 404, message: "not found" };
  vi.mocked(apiGet).mockRejectedValue(old);
  expect((await drawRow(useToolList)).text()).toBe("");
  vi.mocked(apiGet).mockResolvedValue({ surface: "another" });
  expect((await drawRow(useToolList)).text()).toBe("");
});

it("keeps its row where the answer to a change cannot be read", async () => {
  choose = async () => ({});
  const row = await drawRow(useToolList);
  await row.press("sw-tools");
  expect(row.ids()).toEqual(["b-tools-again"]);
  await row.press("b-tools-again");
  expect(row.ids()).toEqual(["sw-tools"]);
});

it("has no row for the list before the first setup or in a browser where there is none", async () => {
  const drawn = async (unset: boolean) => {
    const row = await drawRow(() =>
      createElement(Settings, {
        section: "cpersona",
        shown: true,
        unset,
        onStore: () => {},
      }),
    );
    await act(async () => {});
    return row.text();
  };
  // Before the first setup, with a service that answers for its list and with none.
  const command = "cpersonaコマンド";
  expect(await drawn(true)).toMatch(new RegExp(`^CPersona${NAME}${command}`));
  list = null;
  expect(await drawn(true)).toMatch(new RegExp(`^CPersona${command}`));
  expect(await drawn(false)).toMatch(
    new RegExp(`^CPersona記録先.*変更${NAME}CPersonaサービス.*${command}`),
  );
  // A browser is offered none of them, whatever the service answers.
  list = by("full", null);
  platform.inApp = false;
  expect(await drawn(false)).toBe(
    "CPersonaこの画面はCPersona+アプリでのみ使用できます",
  );
});
