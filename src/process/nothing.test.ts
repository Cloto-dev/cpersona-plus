// The process screen where there is no store to show.
import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { drawRow } from "../settings/testRow";
import type { Own } from "./data";
import { Processes } from "./Process";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const platform = vi.hoisted(() => ({ inApp: true }));
vi.mock("../platform", () => platform);
vi.hoisted(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));

const NONE = {
  home: "/h",
  stores: [],
  embedding: null,
  verbs: { hold: true, start: true },
};
let services: () => Promise<unknown>;
let opened: string[];
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  platform.inApp = true;
  opened = [];
  vi.mocked(invoke).mockImplementation(() => services());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const own: Own = { needed: false, damaged: false, outdated: false };
const screen = (more: Partial<Own> = {}) =>
  drawRow(() =>
    createElement(Processes, {
      own: { ...own, ...more },
      onSetup: () => opened.push("setup"),
      onConnections: () => opened.push("connections"),
      onModel: () => {},
      onRemote: () => {},
    }),
  );

it("says why no store is there, and opens what helps", async () => {
  services = async () => NONE;
  for (const [is, line, way] of [
    // An AI app can use a CPersona on the network all the same.
    [{}, "このPCで使用中の記録先はありません", "connections"],
    [{ needed: true }, "セットアップが未完了です", "setup"],
    [
      { needed: true, damaged: true },
      "インストールしたCPersonaの起動に失敗しました",
      "setup",
    ],
  ] as const) {
    const s = await screen(is);
    const label =
      way === "setup" ? "セットアップを開く" : "AIアプリとの接続を開く";
    expect(s.text()).toBe(`記録先なしプロセス${line}${label}`);
    await s.press("b-proc-way");
    expect(opened.pop()).toBe(way);
    await s.leave();
  }
});

it("does not take a look that failed for no store, and looks again at the press", async () => {
  services = () => Promise.reject("no");
  const s = await screen();
  expect(s.text()).toBe(
    "記録先プロセスサービスの状態の取得に失敗しました再読み込み",
  );
  let answer: (found: unknown) => void = () => {};
  services = () =>
    new Promise((resolve) => {
      answer = resolve;
    });
  const looks = vi.mocked(invoke).mock.calls.length;
  await s.press("b-proc-again");
  expect(vi.mocked(invoke).mock.calls.length).toBe(looks + 1);
  expect(s.text()).toBe("記録先");
  await act(async () => answer(NONE));
  expect(s.ids()).toEqual(["b-proc-way"]);
  await s.leave();
});

it("shows the embedding server also where no store is listed", async () => {
  const embedding = { running: true, version: "0.10.0", act: null };
  services = async () => ({ ...NONE, embedding });
  const s = await screen();
  expect(s.text()).toMatch(/CEmbedding実行中、バージョン0\.10\.0一時停止$/);
  await s.leave();
});

it("asks nothing in a browser, and says that the app is needed", async () => {
  platform.inApp = false;
  vi.mocked(invoke).mockClear();
  const s = await screen();
  expect(s.text()).toBe(
    "記録先プロセスこの画面はCPersona+アプリでのみ使用できます",
  );
  expect(invoke).not.toHaveBeenCalled();
  await s.leave();
});
