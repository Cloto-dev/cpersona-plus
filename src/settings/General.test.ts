import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { General } from "./General";
import type { GeneralSettings } from "./switches";
import { drawRow } from "./testRow";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../platform", () => ({ inApp: true, onMac: true }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const LINE = "オフの場合、ウィンドウを閉じるとCPersona+が終了します";
const ROWS = `起動ログイン時に起動メニューバーに表示${LINE}`;

it("has a failed change say so in place of the row's own line", async () => {
  const now: GeneralSettings = { login: true, icon: true };
  // The system can answer without having taken the change.
  vi.mocked(invoke).mockImplementation(async () => now);
  const row = await drawRow(() => createElement(General));
  expect(row.text()).toBe(ROWS);
  await row.press("sw-tray");
  const failed = "設定の変更に失敗しました";
  expect(row.warned()).toEqual([{ said: failed, alert: true }]);
  expect(row.text()).toBe(ROWS.replace(LINE, failed));
});

it("says a failed change under its own row, until the next change", async () => {
  let answer: (now: GeneralSettings) => void = () => {};
  vi.mocked(invoke).mockImplementation(async (command, said) => {
    if (command === "general") return { login: true, icon: true };
    if ((said as { setting: string }).setting === "login") throw "no";
    return new Promise((resolve) => {
      answer = resolve;
    });
  });
  const row = await drawRow(() => createElement(General));
  await row.press("sw-login");
  expect(row.text()).toBe(
    `起動ログイン時に起動設定の変更に失敗しましたメニューバーに表示${LINE}`,
  );
  await row.press("sw-tray");
  expect(row.text()).toBe(ROWS);
  await act(async () => answer({ login: true, icon: false }));
  expect([row.text(), row.warned()]).toEqual([ROWS, []]);
});

it("warns where the icon cannot be shown", async () => {
  vi.mocked(invoke).mockImplementation(async () => ({
    login: null,
    icon: null,
  }));
  const row = await drawRow(() => createElement(General));
  const said = "アイコンの表示に失敗したか、非対応の環境です";
  expect(row.text()).toBe(`起動メニューバーに表示${said}`);
  expect(row.warned()).toEqual([{ said, alert: false }]);
});

it("has no heading over nothing while there is no answer", async () => {
  vi.mocked(invoke).mockImplementation(() => new Promise(() => {}));
  const row = await drawRow(() => createElement(General));
  expect(row.text()).toBe("");
});

it("says that it waits once the answer takes long", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let answer: (now: GeneralSettings) => void = () => {};
  vi.mocked(invoke).mockImplementation(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
  const row = await drawRow(() => createElement(General));
  await act(async () => vi.advanceTimersByTime(499));
  expect(row.text()).toBe("");
  await act(async () => vi.advanceTimersByTime(1));
  // It is asked already, so there is nothing to press.
  expect([row.text(), row.warned(), row.ids()]).toEqual([
    "起動確認中…",
    [],
    [],
  ]);
  await act(async () => answer({ login: true, icon: true }));
  expect(row.text()).toBe(ROWS);
});

it("says that the settings could not be read, and reads them again at the press", async () => {
  const lost = "起動の設定の取得に失敗しました";
  let answer = () => Promise.reject<GeneralSettings>("no");
  vi.mocked(invoke).mockImplementation(() => answer());
  const row = await drawRow(() => createElement(General));
  expect(row.text()).toBe(`起動${lost}再読み込み`);
  // Until the answer it says that it asks, and fails again the same way.
  let refuse: (why: string) => void = () => {};
  answer = () =>
    new Promise((_, no) => {
      refuse = no;
    });
  await row.press("b-general-again", true);
  const asked = vi.mocked(invoke).mock.calls.length;
  await row.press("b-general-again");
  expect(vi.mocked(invoke).mock.calls.length).toBe(asked);
  expect([row.text(), row.ids()]).toEqual([
    "起動確認中…再読み込み",
    ["b-general-again-"],
  ]);
  await act(async () => refuse("no"));
  expect(row.text()).toBe(`起動${lost}再読み込み`);
  answer = async () => ({ login: true, icon: true });
  await row.press("b-general-again");
  expect(row.text()).toBe(ROWS);
  // The keyboard goes on from the first row that came.
  expect(row.focused()).toBe("ログイン時に起動");
  // What was read stands when a later read fails.
  answer = () => Promise.reject("no");
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(row.text()).toBe(ROWS);
});
