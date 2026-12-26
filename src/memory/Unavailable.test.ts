import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ApiError } from "../api";
import type { AppStatus } from "../connections/apps";
import type { Store } from "../process/data";
import { blankPage, Part } from "../testPage";
import { Unavailable, Ways } from "./Unavailable";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../platform", () => ({ inApp: true }));

const UNREACHABLE: ApiError = { kind: "unreachable", message: "none" };
const STORE: Store = {
  path: "/h/.cpersona/memory.db",
  chosen: false,
  old: false,
  version: null,
  memory: null,
  behind: false,
  running: false,
  started_at: null,
  last_used: null,
  held: false,
  holdable: true,
  startable: true,
  act: null,
};

let end = async () => {};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { page, window } = blankPage();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", page);
});
afterEach(async () => {
  await end();
  vi.unstubAllGlobals();
});

/** The screen on a computer with these stores and AI apps, and what its buttons did. */
async function shown(
  on: { stores?: Partial<Store>[]; apps?: Partial<AppStatus>[]; can?: boolean },
  needed = false,
  error = UNREACHABLE,
  damaged = false,
) {
  const did: string[] = [];
  let running = false;
  const can = on.can ?? true;
  vi.mocked(invoke).mockImplementation((async (
    command: string,
    args: object,
  ) => {
    did.push([command, ...Object.values(args ?? {})].join(" "));
    if (command === "services")
      return {
        home: "/h",
        stores: (on.stores ?? []).map((s) => ({ ...STORE, ...s, running })),
        embedding: null,
        verbs: { hold: can, start: can },
      };
    if (command === "connections_status") return on.apps ?? [];
    expect(command).toBe("service_act");
    running = true;
  }) as typeof invoke);
  const place = new Part("DIV", document);
  const root = createRoot(place as unknown as Element);
  const value = {
    needed,
    stage: "done",
    damaged,
    setup: () => did.push("setup"),
    connections: () => did.push("connections"),
    remote: (id: string | null) => did.push(`remote ${id}`),
    register: () => did.push("register"),
  };
  const screen = createElement(Unavailable, {
    error,
    onRetry: () => did.push("retry"),
  });
  await act(async () => root.render(createElement(Ways, { value }, screen)));
  end = async () => {
    await act(async () => root.unmount());
    end = async () => {};
  };
  const ids = ["start", "setup", "conn", "register"].map((id) => `b-na-${id}`);
  return {
    did,
    text: place.textContent,
    /** The buttons besides the one that reads again, which is always there. */
    offers: () => ids.filter((id) => place.find((part) => part.id === id)),
    click: (id: string) =>
      act(async () => {
        const target = place.find((part) => part.id === id);
        if (!target) throw new Error(`no ${id}`);
        for (const hear of place.listeners) hear({ type: "click", target });
      }),
  };
}

const LOOKS = ["services", "connections_status"];

it("starts a store that is kept stopped, and reads the memories then", async () => {
  const s = await shown({ stores: [{ held: true }], apps: [{ ours: true }] });
  expect(s.text).toContain("記録先 ~/.cpersona/memory.db のサービス");
  expect(s.text).toContain("停止中です。");
  expect(s.text).not.toMatch(/自動で起動|待機中/);
  expect(s.offers()).toEqual(["b-na-start"]);
  expect(s.did).toEqual(LOOKS);
  await s.click("b-na-start");
  const start = "service_act start /h/.cpersona/memory.db";
  expect(s.did).toEqual([...LOOKS, start, ...LOOKS, "retry"]);
});

it("says of a paused store that it also starts by itself", async () => {
  const s = await shown({ stores: [{}], apps: [{ ours: true }] });
  expect(s.text).toContain("待機中です。");
  expect(s.text).toContain("自動で起動するほか、「起動」で起動できます。");
  expect(s.offers()).toEqual(["b-na-start"]);
});

it("does not say that a store only an old CPersona opens starts by itself", async () => {
  const on = { stores: [{ old: true }], apps: [{ local: "old" as const }] };
  const s = await shown(on);
  expect(s.text).toContain("自動起動には対応していません。");
  expect(s.text).not.toMatch(/待機中|自動で起動する/);
  expect(s.offers()).toEqual(["b-na-start"]);
});

it("offers no start that the app cannot do", async () => {
  const s = await shown({ stores: [{ held: true }], can: false });
  expect(s.text).toContain("停止中です。");
  expect(s.text).not.toContain("「起動」");
  expect(s.offers()).toEqual([]);
});

it("offers the setup for a store kept stopped that nothing here can start", async () => {
  // Another install's app is there too, which does not start it either.
  const apps = [{ other: true, local: "other" as const }];
  for (const damaged of [false, true]) {
    const on = { stores: [{ held: true }], apps, can: false };
    const s = await shown(on, true, UNREACHABLE, damaged);
    expect(s.text).toContain("停止中です。");
    expect(s.text).toContain("セットアップまたは修復が必要です。");
    expect(s.offers()).toEqual(["b-na-setup"]);
    await end();
  }
  // One that is being started waits for nothing else.
  const act = { verb: "start", stage: "doing" } as const;
  const starting = await shown({ stores: [{ held: true, act }] }, true);
  expect(starting.offers()).toEqual([]);
  await end();
  // One that the app can start needs no setup for it.
  const s = await shown({ stores: [{ held: true }] }, true);
  expect(s.text).not.toContain("セットアップ");
  expect(s.offers()).toEqual(["b-na-start"]);
});

it("offers the setup and the switch for another install without a service", async () => {
  const apps = [{ other: true, local: "old" as const }];
  const s = await shown({ apps }, true);
  expect(s.text).toContain("2.7未満のため");
  expect(s.text).not.toContain("自動で起動");
  expect(s.offers()).toEqual(["b-na-setup", "b-na-conn"]);
  await s.click("b-na-setup");
  await s.click("b-na-conn");
  expect(s.did.slice(2)).toEqual(["setup", "connections"]);
  await end();
  // Only the switch is left once the app's own CPersona is there.
  const after = await shown({ apps });
  expect(after.text).not.toContain("セットアップ");
  expect(after.offers()).toEqual(["b-na-conn"]);
});

it("leads to where the server that the AI apps use can be registered", async () => {
  const apps = [{ other: true, remote: "set" as const }];
  const s = await shown({ apps }, true);
  expect(s.text).toContain("AIアプリの接続先は未登録のリモートサーバーです。");
  expect(s.text).toContain("サーバーを追加してください。");
  expect(s.offers()).toEqual(["b-na-register"]);
  await s.click("b-na-register");
  expect(s.did.slice(2)).toEqual(["register"]);
});

it("offers the setup where nothing is set up, and claims no connector", async () => {
  const s = await shown({}, true);
  expect(s.text).toContain("セットアップが完了していない");
  expect(s.text).not.toContain("コネクター");
  expect(s.offers()).toEqual(["b-na-setup"]);
  await end();
  const seen = await shown({ apps: [{ remote: "seen" }] }, true);
  expect(seen.text).toContain("コネクターで使用中のCPersona");
  expect(seen.offers()).toEqual(["b-na-setup"]);
});

it("says that a CPersona that was set up has to be repaired", async () => {
  const apps = [{ ours: true }];
  const s = await shown({ apps }, true, UNREACHABLE, true);
  expect(s.text).toContain("正常に起動しません");
  expect(s.text).toContain("修復してください。");
  expect(s.text).not.toContain("完了していない");
  expect(s.offers()).toEqual(["b-na-setup"]);
});

it("says what it said of anything else", async () => {
  const s = await shown({ apps: [{ ours: true }] });
  expect(s.text).toContain(
    "CPersonaサービスが未起動、または応答がありません。AIアプリで記憶を使用すると自動で起動するため、",
  );
  expect(s.offers()).toEqual([]);
});

it("looks for no reason when the service answered", async () => {
  const error: ApiError = { kind: "http", status: 500, message: "broken" };
  const s = await shown({ stores: [{ held: true }] }, true, error);
  expect(s.text).toContain("broken");
  expect(s.did).toEqual([]);
});
