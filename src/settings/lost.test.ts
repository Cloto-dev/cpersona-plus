// The sections that read more than one thing, where some of it cannot be read.
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type ApiError, apiGet } from "../api";
import { Ways } from "../memory/Unavailable";
import { type Update, UpdateOf } from "../update/useUpdate";
import { EmbeddingModel } from "./EmbeddingModel";
import { Report } from "./Report";
import { drawRow } from "./testRow";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn() }));
vi.mock("@tauri-apps/api/path", () => ({ homeDir: async () => "/h" }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("../platform", () => ({ inApp: true, onMac: true }));
vi.mock("../useShown", () => ({ useShown: () => true }));
vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  apiGet: vi.fn(),
}));

const MODEL = {
  state: "ready",
  model: "bge-m3-int8",
  dir: null,
  received: 590e6,
  offer: null,
  verified_at: null,
  running: null,
  failure: null,
};
const COUNT = {
  memories: { without_embedding: 2 },
  episodes: { without_embedding: 1 },
};

let model: (() => Promise<unknown>) | null;
let count: () => Promise<unknown>;
let asked: string[];
beforeEach(() => {
  asked = [];
  model = async () => MODEL;
  count = async () => COUNT;
  vi.mocked(invoke).mockImplementation((async (command: string) => {
    asked.push(command);
    if (command === "embedding_status" && model) return model();
    throw { detail: "no" };
  }) as typeof invoke);
  vi.mocked(apiGet).mockImplementation((async (route: string) => {
    asked.push(route);
    return route === "state" ? count() : { store: "/h/s.db" };
  }) as typeof apiGet);
  vi.mocked(getVersion).mockRejectedValue("no");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("reads again only what could not be read of the model and the records", async () => {
  const fails = (e: ApiError) => {
    count = () => Promise.reject(e);
  };
  fails({ kind: "http", status: 500, message: "" });
  const row = await drawRow(() => createElement(EmbeddingModel));
  expect(row.text()).toContain("埋め込み欠損件数の取得に失敗しました");
  expect(row.ids()).toEqual(["b-verify", "b-model-again"]);
  asked = [];
  fails({ kind: "unreachable", message: "" });
  await row.press("b-model-again");
  expect(asked).toEqual(["state"]);
  expect(row.text()).toContain("埋め込み欠損CPersonaサービスに接続できません");
  count = async () => COUNT;
  await row.press("b-model-again");
  expect(row.text()).toContain("埋め込み欠損3件(記憶2件、エピソード1件)");
  expect(row.ids()).toEqual(["b-verify"]);
  await row.leave();

  model = null;
  const lost = await drawRow(() => createElement(EmbeddingModel));
  expect(lost.ids()).toEqual(["b-model-again"]);
  asked = [];
  await lost.press("b-model-again");
  expect(asked).toEqual(["embedding_status"]);
});

it("opens the setup from the model's section where that is not done or has an update", async () => {
  const setup = vi.fn();
  const ways = {
    needed: true,
    damaged: false,
    stage: "",
    setup,
    connections() {},
    remote() {},
    register() {},
  };
  for (const [state, button] of [
    ["not_set_up", "b-model-setup"],
    // An older CPersona, which the setup replaces.
    ["unavailable", "b-model-update"],
  ]) {
    model = async () => ({ ...MODEL, state, model: null });
    const row = await drawRow(() =>
      createElement(Ways, { value: ways }, createElement(EmbeddingModel)),
    );
    expect(row.ids()).toEqual([button]);
    setup.mockClear();
    await row.press(button);
    expect(setup).toHaveBeenCalledTimes(1);
    await row.leave();
  }
});

it("offers the model once an update that went on behind the section is done", async () => {
  const offer = { host: "huggingface.co", total: 590e6, statement: "" };
  model = async () => ({ ...MODEL, state: "unavailable", model: null });
  let stage = "done";
  const row = await drawRow(() => {
    const ways = { needed: false, damaged: false, stage, setup() {} };
    return createElement(
      Ways,
      { value: { ...ways, connections() {}, remote() {}, register() {} } },
      createElement(EmbeddingModel),
    );
  });
  stage = "runs";
  await row.draw();
  expect(row.ids()).toEqual(["b-model-update"]);
  model = async () => ({ ...MODEL, state: "absent", received: 0, offer });
  count = async () => ({ ...COUNT, episodes: { without_embedding: 0 } });
  asked = [];
  stage = "done";
  await row.draw();
  expect(row.ids()).toEqual(["b-download"]);
  expect(row.text()).toContain("2件(記憶2件、エピソード0件)");
  // Asked once, and not at each look of the page.
  await row.draw();
  expect(asked.filter((a) => a === "embedding_status")).toHaveLength(1);
  await row.leave();
});

it("does not offer the model while the app is being replaced", async () => {
  const offer = { host: "huggingface.co", total: 590e6, statement: "" };
  model = async () => ({ ...MODEL, state: "absent", received: 0, offer });
  let kind = "ready";
  const row = await drawRow(() =>
    createElement(
      UpdateOf,
      { value: { now: { stage: { kind } } } as unknown as Update },
      createElement(EmbeddingModel),
    ),
  );
  expect(row.ids()).toEqual(["b-download"]);
  kind = "installing";
  await row.draw();
  expect(row.ids()).toEqual(["b-download-"]);
  kind = "ready";
  await row.draw();
  await row.press("b-download");
  expect(row.ids()).toEqual(["b-download-no", "b-download-yes"]);
  kind = "installing";
  await row.draw();
  expect(row.ids()).toEqual(["b-download-no", "b-download-yes-"]);
  await row.leave();
});

it("says that nothing could be found for the summary, once nothing was", async () => {
  vi.useFakeTimers();
  const LOST = "要約の作成に必要な情報の取得に失敗しました";
  const held: (() => void)[] = [];
  vi.mocked(getVersion).mockImplementation(
    () => new Promise((_, no) => held.push(() => no("no"))),
  );
  const row = await drawRow(() => createElement(Report));
  // The version may still come.
  expect(row.text()).not.toContain(LOST);
  expect(row.ids()).toEqual(["b-copy-"]);
  held[0]();
  await row.draw();
  expect(row.text()).toContain(`${LOST}再読み込み`);
  // Nor is a summary offered that says only that.
  expect(row.text()).not.toContain("取得失敗");
  expect(row.ids()).toEqual(["b-report-again", "b-copy-"]);
  vi.mocked(getVersion).mockResolvedValue("0.1.0");
  await row.press("b-report-again");
  expect(row.text()).toContain("CPersona+ 0.1.0");
  await row.leave();
});

it("says in the summary what could not be found, and asks again for it", async () => {
  vi.useFakeTimers();
  const SOME = "一部の情報の取得に失敗しました";
  const answers: Record<string, unknown> = {
    computer: { system: "macOS", version: "26.1", arch: "arm64" },
    provision_state: { state: { state: "ready", version: "2.7.0b1" } },
  };
  let held: Promise<void> | null = null;
  vi.mocked(getVersion).mockImplementation(async () => {
    await held;
    return "0.1.0";
  });
  vi.mocked(invoke).mockImplementation((async (command: string) => {
    await held;
    if (command in answers) return answers[command];
    throw "no";
  }) as typeof invoke);
  const row = await drawRow(() => createElement(Report));
  await row.draw();
  const LOST = [
    "CPersona+ 0.1.0 / CPersona 2.7.0b1 / macOS 26.1 (arm64)",
    "初回セットアップ: 完了",
    "サービス: 取得失敗",
    "AIアプリとの接続: 取得失敗",
    "記録先: 取得失敗",
  ].join("\n");
  expect(row.text()).toContain(`${LOST}${SOME}再読み込み`);
  expect(row.warned()).toEqual([{ said: SOME, alert: true }]);
  expect(row.ids()).toEqual(["b-report-again", "b-copy"]);

  answers.services = { home: "/h", stores: [] };
  answers.connections_status = [];
  let come = () => {};
  held = new Promise((go) => {
    come = go;
  });
  await row.press("b-report-again", true);
  // What was found stands meanwhile.
  expect(row.text()).toContain(`${LOST}確認中…再読み込み`);
  expect(row.ids()).toEqual(["b-report-again-", "b-copy"]);
  await act(async () => come());
  await row.draw();
  expect(row.text()).toContain("AIアプリとの接続: なし\n記録先: なし要約を");
  expect(row.ids()).toEqual(["b-copy"]);
  expect(row.focused()).not.toBeNull();
  await row.leave();
});
