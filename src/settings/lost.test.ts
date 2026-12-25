// The sections that read more than one thing, where some of it cannot be read.
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type ApiError, apiGet } from "../api";
import { Ways } from "../memory/Unavailable";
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

it("opens the setup from the model's section where that is not done", async () => {
  model = async () => ({ ...MODEL, state: "not_set_up", model: null });
  const setup = vi.fn();
  const ways = {
    needed: true,
    damaged: false,
    stage: "",
    setup,
    connections() {},
  };
  const row = await drawRow(() =>
    createElement(Ways, { value: ways }, createElement(EmbeddingModel)),
  );
  await row.press("b-model-setup");
  expect(setup).toHaveBeenCalledTimes(1);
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
  vi.mocked(getVersion).mockResolvedValue("0.1.0");
  await row.press("b-report-again");
  expect(row.text()).toContain("CPersona+ 0.1.0");
  expect(row.ids()).toEqual(["b-copy"]);
  await row.leave();
});
