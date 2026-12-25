import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SETTINGS_SECTIONS } from "../screens";
import { ask, useCommandLine } from "./CommandLine";
import { Settings } from "./Settings";
import type { Look } from "./terminalCommand";
import { drawRow } from "./testRow";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const platform = vi.hoisted(() => ({ inApp: true, onMac: true }));
vi.mock("../platform", () => platform);
vi.mock("../useShown", () => ({ useShown: () => true }));

/** What the app is asked, each answered by hand. */
function asked() {
  const calls: {
    said: unknown[];
    answer: (look: Look) => Promise<void>;
    refuse: (look: Look | object | string | null) => Promise<void>;
  }[] = [];
  vi.mocked(invoke).mockImplementation(
    (...said) =>
      new Promise((answer, refuse) =>
        calls.push({
          said,
          answer: (look) => act(async () => answer(look)),
          refuse: (look) => act(async () => refuse(look)),
        }),
      ),
  );
  return calls;
}

const NOTHING: Look = {
  finds: "nothing",
  at: null,
  by: null,
  added: false,
  place: "~/.local/bin",
  line: null,
  set_up: true,
};
const ANOTHER: Look = {
  ...NOTHING,
  finds: "another",
  at: "~/x/cpersona",
  place: "~/bin",
};
const OURS: Look = {
  ...NOTHING,
  finds: "ours",
  at: "~/.local/bin/cpersona",
  added: true,
  place: null,
};
const LINE: Look = {
  ...NOTHING,
  place: null,
  line: { text: 'export PATH="$PATH:$HOME/x"', file: "~/.zshrc" },
};
const NAME = "cpersonaコマンド";
const NONE = "ターミナルにcpersonaコマンドがありません";
const USED = "CPersona+以外でインストールしたコマンドを使用中です";
const FAILED = { said: "設定の変更に失敗しました", alert: true };
/** What the panel says before the app's command is put before the one at `at`. */
const over = (at: string) =>
  `~/binに追加し、現在の${at}より優先して使用します。既存のコマンドは削除しません。追加する`;

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  platform.inApp = true;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("adds with the command the screen showed, and looks and removes without one", () => {
  ask("look", null);
  ask("add", "~/.local/bin/cpersona");
  ask("add", null);
  ask("remove", "~/.local/bin/cpersona");
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["terminal_command"],
    ["terminal_command_add", { at: "~/.local/bin/cpersona" }],
    ["terminal_command_add", { at: null }],
    ["terminal_command_remove"],
  ]);
});

it("is in the settings' section for CPersona, and in no other", () => {
  for (const entry of SETTINGS_SECTIONS) {
    if (!("id" in entry)) continue;
    const section = entry.id;
    const html = renderToStaticMarkup(
      createElement(Settings, {
        section,
        shown: true,
        unset: false,
        onStore: () => {},
      }),
    );
    expect(html.includes(NAME), section).toBe(section === "cpersona");
  }
});

it("looks when it is shown, and says so until the app has answered", async () => {
  const calls = asked();
  const row = await drawRow(useCommandLine);
  expect(calls.map((c) => c.said)).toEqual([["terminal_command"]]);
  expect([row.text(), row.ids()]).toEqual([`${NAME}確認中…`, []]);
  await calls[0].answer(NOTHING);
  expect([row.text(), row.ids()]).toEqual([
    `${NAME}${NONE}追加`,
    ["b-cmd-add"],
  ]);
});

it("asks nothing in a browser, and shows nothing there", async () => {
  const calls = asked();
  platform.inApp = false;
  const row = await drawRow(useCommandLine);
  expect([calls.length, row.text()]).toEqual([0, ""]);
});

it("adds from what it shows, and offers no second press until that is done", async () => {
  const calls = asked();
  const row = await drawRow(useCommandLine);
  await calls[0].answer(ANOTHER);
  expect(row.warned()).toEqual([{ said: USED, alert: false }]);
  // The other command is named first, and nothing is done yet.
  await row.press("b-cmd-add");
  expect(row.text()).toBe(`${NAME}${USED}追加${over("~/x/cpersona")}`);
  expect(calls).toHaveLength(1);
  await row.press("b-cmd-ok");
  expect(calls[1].said).toEqual([
    "terminal_command_add",
    { at: "~/x/cpersona" },
  ]);
  expect(row.ids()).toEqual(["b-cmd-add", "b-cmd-ok-"]);
  await row.press("b-cmd-ok");
  expect(calls).toHaveLength(2);
  await calls[1].answer(OURS);
  // With the app's own in use there is nothing to say.
  expect([row.text(), row.ids()]).toEqual([`${NAME}削除`, ["b-cmd-remove"]]);
});

it("is put before no command that the user was not shown, also after a refusal", async () => {
  const calls = asked();
  const row = await drawRow(useCommandLine);
  await calls[0].answer(NOTHING);
  await row.press("b-cmd-add");
  expect(calls[1].said[1]).toEqual({ at: null });
  // Another one came since, so the app refused.
  await calls[1].refuse(ANOTHER);
  const refused = `${NAME}${FAILED.said}追加`;
  expect([row.text(), row.warned()]).toEqual([refused, [FAILED]]);
  await row.press("b-cmd-add");
  expect(row.text()).toBe(`${refused}${over("~/x/cpersona")}`);
  expect(calls).toHaveLength(2);

  // The next change takes the old failure away. Refused for yet another command, it has
  // to be asked anew, as the panel's words were of the one before.
  await row.press("b-cmd-ok");
  expect(calls[2].said[1]).toEqual({ at: "~/x/cpersona" });
  expect(row.warned()).toEqual([{ said: USED, alert: false }]);
  await calls[2].refuse({ ...ANOTHER, at: "~/y/cpersona" });
  expect([row.text(), row.ids()]).toEqual([refused, ["b-cmd-add"]]);
  await row.press("b-cmd-add");
  expect(row.text()).toBe(`${refused}${over("~/y/cpersona")}`);
  expect(calls).toHaveLength(3);
});

it("keeps what was there where a refusal does not say what is found", async () => {
  const calls = asked();
  const row = await drawRow(useCommandLine);
  await calls[0].answer(NOTHING);
  await row.press("b-cmd-add");
  await calls[1].refuse(null);
  expect(row.warned()).toEqual([FAILED]);
  expect(row.ids()).toEqual(["b-cmd-add"]);
});

it("drops an answer that comes after it was taken away", async () => {
  for (const how of ["answer", "refuse"] as const) {
    const calls = asked();
    const row = await drawRow(useCommandLine);
    await row.leave();
    // Nothing is drawn any more, so what is seen is whether the answer is looked at.
    const looked = vi.fn(() => "nothing" as const);
    const late = Object.defineProperty({ ...NOTHING }, "finds", {
      get: looked,
    });
    await calls[0][how](late);
    expect(looked, how).not.toHaveBeenCalled();
  }
});

it("asks again once the first setup is done", async () => {
  const calls = asked();
  const looks = () => calls.filter((c) => c.said[0] === "terminal_command");
  let unset = true;
  const row = await drawRow(() =>
    createElement(Settings, {
      section: "cpersona",
      shown: true,
      unset,
      onStore: () => {},
    }),
  );
  await looks()[0].answer({ ...NOTHING, place: null, set_up: false });
  const before = `CPersona${NAME}初回セットアップが未完了のため追加できません`;
  expect(row.text().endsWith(before), row.text()).toBe(true);
  await row.draw();
  expect(looks()).toHaveLength(1);
  unset = false;
  await row.draw();
  expect(looks()).toHaveLength(2);
  await looks()[1].answer(NOTHING);
  expect(row.text().endsWith(`${NAME}${NONE}追加`), row.text()).toBe(true);
});

it("says that the app could not look, and looks again at the press", async () => {
  const lost = "コマンドの確認に失敗しました";
  const refusals = [null, "Command terminal_command not found", { why: "no" }];
  for (const why of refusals) {
    const calls = asked();
    const row = await drawRow(useCommandLine);
    await calls[0].refuse(why);
    expect(row.text()).toBe(`${NAME}${lost}再読み込み`);
    expect(row.warned()).toEqual([{ said: lost, alert: false }]);
    await row.press("b-cmd-again", true);
    expect(row.text()).toBe(`${NAME}確認中…再読み込み`);
    expect([row.warned(), row.ids()]).toEqual([[], ["b-cmd-again-"]]);
    // The keyboard stays at the button, which does nothing until the answer.
    expect(row.focused()).toBe("再読み込み");
    await row.press("b-cmd-again");
    expect(calls.map((c) => c.said)).toEqual([
      ["terminal_command"],
      ["terminal_command"],
    ]);
    await calls[1].answer(OURS);
    expect(row.text()).toBe(`${NAME}削除`);
    expect(row.focused()).toBe(`${NAME}削除`);
    await row.leave();
  }
});

it("shows the steps under the row at a press, and looks again from there", async () => {
  const calls = asked();
  const row = await drawRow(useCommandLine);
  await calls[0].answer(LINE);
  const closed = `${NAME}${NONE}手順を表示`;
  const isClosed = () => {
    expect([row.text(), row.ids()]).toEqual([closed, ["b-cmd-steps"]]);
    expect(row.expanded("b-cmd-steps")).toBe("false");
  };
  isClosed();
  await row.press("b-cmd-steps");
  const steps = `次の1行を~/.zshrcに追記してから「再確認」を押してください。${LINE.line?.text}コピー再確認`;
  expect(row.text()).toBe(`${closed}${steps}`);
  expect(row.ids()).toEqual(["b-cmd-steps", "b-cmd-copy", "b-cmd-look"]);
  expect(row.expanded("b-cmd-steps")).toBe("true");
  await row.press("b-cmd-steps");
  isClosed();

  // Looked again with nothing done: the steps stay.
  await row.press("b-cmd-steps");
  await row.press("b-cmd-look");
  expect(calls[1].said).toEqual(["terminal_command"]);
  await calls[1].answer(LINE);
  expect(row.text()).toBe(`${closed}${steps}`);

  // Once there are none they go, and are closed if they come back.
  await row.press("b-cmd-look");
  await calls[2].answer({ ...LINE, finds: "unknown" });
  expect(row.ids()).toEqual(["b-cmd-look"]);
  await row.press("b-cmd-look");
  await calls[3].answer(LINE);
  isClosed();
});

it("has no command to copy where it is not known how the other one was installed", async () => {
  const calls = asked();
  const row = await drawRow(useCommandLine);
  await calls[0].answer({ ...ANOTHER, place: null });
  await row.press("b-cmd-steps");
  expect(row.ids()).toEqual(["b-cmd-steps", "b-cmd-look"]);
});

it("copies the line it shows, and says so for a while", async () => {
  const copied: string[] = [];
  vi.stubGlobal("navigator", {
    clipboard: { writeText: async (text: string) => copied.push(text) },
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const calls = asked();
  const row = await drawRow(useCommandLine);
  await calls[0].answer(LINE);
  await row.press("b-cmd-steps");
  await row.press("b-cmd-copy");
  expect(copied).toEqual([LINE.line?.text]);
  expect(row.text()).toContain("コピー済み");
  await act(async () => vi.advanceTimersByTime(1800));
  expect(row.text()).not.toContain("コピー済み");
});
