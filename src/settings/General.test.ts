import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { General } from "./General";
import type { GeneralSettings } from "./switches";
import { drawRow } from "./testRow";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../platform", () => ({ inApp: true, onMac: true }));
afterEach(() => vi.unstubAllGlobals());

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
  vi.mocked(invoke).mockImplementation(() => Promise.reject("no"));
  const row = await drawRow(() => createElement(General));
  expect(row.text()).toBe("");
});
