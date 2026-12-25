import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { blankPage, Part } from "../testPage";
import { Processes } from "./Process";
import type { Answer, Said } from "./vectors";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../platform", () => ({ inApp: true }));
vi.hoisted(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));

const A = "/a.db";
const B = "/b.db";
const missing = (remaining: number): Said => ({
  kind: "counts",
  repairing: false,
  fill: "idle",
  server_ok: true,
  done: 0,
  total: remaining,
  remaining,
  failed: 0,
});

let end = async () => {};
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const { page, window } = blankPage();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", page);
});
afterEach(async () => {
  await end();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** The screen with the stores A and B, whose services run where `started` says when. */
async function opened(
  started: Record<string, number | null>,
  verbs = { hold: true, start: true },
  old?: string,
  behind?: string,
) {
  let setups = 0;
  let connections = 0;
  const own = { needed: !verbs.start, damaged: false, outdated: false };
  const props = {
    own,
    onSetup: () => setups++,
    onConnections: () => connections++,
  };
  const asked: { store: string; answer: (said: Said) => Promise<void> }[] = [];
  const added: unknown[] = [];
  const acted: unknown[] = [];
  vi.mocked(invoke).mockImplementation(((command: string, args: never) => {
    if (command === "services")
      return Promise.resolve({
        home: "/home",
        stores: [A, B].map((path) => ({
          path,
          chosen: false,
          old: path === old,
          version: null,
          behind: path === behind,
          running: started[path] !== null,
          started_at: started[path],
          last_used: null,
          held: false,
          holdable: true,
          startable: true,
          act: null,
        })),
        embedding: null,
        verbs,
      });
    if (command === "service_act") {
      acted.push(args);
      return Promise.resolve();
    }
    if (command === "vectors_add") {
      added.push(args);
      return new Promise(() => {});
    }
    expect(command).toBe("vectors");
    const { store } = args as { store: string };
    return new Promise<Answer>((heard) => {
      const answer = (said: Said) =>
        act(async () =>
          heard({ said, known: true, model: "bge-m3-int8", press: null }),
        );
      asked.push({ store, answer });
    });
  }) as typeof invoke);

  const place = new Part("DIV", document);
  const root = createRoot(place as unknown as Element);
  await act(async () => root.render(createElement(Processes, props)));
  end = async () => {
    await act(async () => root.unmount());
    end = async () => {};
  };
  return {
    asked,
    added,
    acted,
    stores: () => asked.map((a) => a.store),
    setups: () => setups,
    connections: () => connections,
    text: () => place.textContent,
    has: (id: string) => !!place.find((part) => part.id === id),
    /** The next look at the services. */
    look: () => act(async () => vi.advanceTimersByTimeAsync(5000)),
    focus: () => act(async () => window.dispatchEvent(new Event("focus"))),
    click: (id: string) =>
      act(async () => {
        const target = place.find((part) => part.id === id);
        if (!target) throw new Error(`no ${id}`);
        for (const hear of place.listeners) hear({ type: "click", target });
      }),
  };
}

it("shows what the service of the store that is shown says, and no other's", async () => {
  const s = await opened({ [A]: 100, [B]: 100 });
  expect(s.stores()).toEqual([A]);
  expect(s.text()).not.toContain("埋め込み");
  await s.asked[0].answer(missing(7));
  expect(s.text()).toContain("埋め込みのない記録が7件あり");
  await s.focus();
  await s.click("ps-1");
  expect(s.text(), "before B has answered").not.toContain("埋め込み");
  expect(s.stores()).toEqual([A, A, B]);
  await s.asked[1].answer(missing(6));
  expect(s.text(), "a late answer of A").not.toContain("埋め込み");
  await s.asked[2].answer(missing(3));
  expect(s.text()).toContain("埋め込みのない記録が3件あり");
  await s.focus();
  expect(s.stores(), "A is followed no more").toEqual([A, A, B, B]);
});

it("leads to the setup from a service that takes it to be started", async () => {
  const started: Record<string, number | null> = { [A]: 100, [B]: null };
  const s = await opened(started, { hold: false, start: false });
  const why = "CPersona+のセットアップが完了していないため";
  expect([s.text().includes(why), s.has("b-svc-way")]).toEqual([false, false]);
  // It is paused: what starts it again from here is not there.
  started[A] = null;
  await s.look();
  expect(s.text()).toContain(why);
  await s.click("b-svc-way");
  expect(s.setups()).toBe(1);
  await end();
  const done = await opened(started);
  expect(done.text()).not.toContain(why);
  expect(done.has("b-svc-way")).toBe(false);
});

it("leads to the connections from a store that only an old CPersona opens", async () => {
  const s = await opened({ [A]: null, [B]: null }, undefined, A);
  // In the list and in the row of the service.
  expect(s.text()?.split("未起動").length).toBe(3);
  expect(s.text()).toContain("サービスは自動で起動しません");
  await s.click("b-svc-way");
  expect([s.connections(), s.setups()]).toEqual([1, 0]);
  await s.click("ps-1");
  expect(s.text()).not.toContain("2.7未満");
  expect(s.has("b-svc-way")).toBe(false);
});

it("shows nothing of one store for another where neither service runs", async () => {
  const s = await opened({ [A]: null, [B]: null });
  await s.asked[0].answer({ kind: "stopped" });
  expect(s.text()).toContain("埋め込みの状態を確認できません。");
  await s.click("ps-1");
  expect(s.text()).not.toContain("埋め込みの状態を確認できません。");
  expect(s.stores()).toEqual([A, B]);
});

it("asks when the look at the services finds one started or stopped, and else not", async () => {
  const started: Record<string, number | null> = { [A]: null, [B]: null };
  const s = await opened(started);
  await s.asked[0].answer({ kind: "stopped" });
  await s.look();
  expect(s.asked.length).toBe(1);
  started[A] = 100;
  await s.look();
  expect(s.asked.length).toBe(2);
  await s.asked[1].answer(missing(7));
  await s.look();
  await s.look();
  expect(s.asked.length).toBe(2);
  started[A] = null;
  await s.look();
  expect(s.asked.length).toBe(3);
});

it("has the missing ones of the store that is shown made with the button", async () => {
  const s = await opened({ [A]: 100, [B]: 100 });
  await s.click("ps-1");
  await s.asked[1].answer(missing(7));
  await s.click("b-vec-add");
  expect(s.added).toEqual([{ store: B }]);
  expect(s.text()).toContain("修復・追加中");
});

it("asks nothing more once the screen is closed", async () => {
  const s = await opened({ [A]: 100, [B]: 100 });
  await s.asked[0].answer({ ...missing(7), fill: "running" } as Said);
  await end();
  await s.look();
  await s.focus();
  expect(s.asked.length).toBe(1);
});

it("has an older service replaced where the button says so", async () => {
  const p = await opened({ [A]: 1, [B]: null }, undefined, undefined, A);
  expect(p.text()).toContain("アップデートしてください");
  await p.click("b-svc-way");
  expect(p.acted).toEqual([{ verb: "start", store: A }]);
  expect([p.setups(), p.connections()]).toEqual([0, 0]);
});

it("leads to the setup from an older service no CPersona is there to replace", async () => {
  const neither = { hold: false, start: false };
  const p = await opened({ [A]: 1, [B]: null }, neither, undefined, A);
  expect(p.text()).toContain("セットアップを完了してください");
  await p.click("b-svc-way");
  expect([p.setups(), p.acted.length]).toEqual([1, 0]);
});
