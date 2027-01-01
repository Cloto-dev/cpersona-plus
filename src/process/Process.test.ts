import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { blankPage, Part } from "../testPage";
import type { Embedding, Store } from "./data";
import { Processes } from "./Process";
import type { Answer, Said } from "./vectors";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../platform", () => ({ inApp: true }));
vi.hoisted(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));

const A = "/a.db";
const B = "/b.db";
const SERVICE = "CPersonaサービス";
const MODEL = "bge-m3 (int8)";
const neither = { hold: false, start: false };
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

const has = (part: Part, name: string, value: string) =>
  part.attributes[name] === value;
const buttons = (part: Part): string[] =>
  part.nodeName === "BUTTON"
    ? [has(part, "disabled", "") ? `(${part.textContent})` : part.textContent]
    : part.children.flatMap(buttons);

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

/** The screen with the stores A and B, whose services run where `started` says when, and A
 *  as the rest of the second argument has it. */
async function opened(
  started: Record<string, number | null>,
  {
    verbs = { hold: true, start: true },
    outdated = false,
    embedding = null,
    remote = null,
    acts = () => Promise.resolve(),
    ...a
  }: {
    verbs?: { hold: boolean; start: boolean };
    /** Whether the CPersona the app set up is older than the one it comes with. */
    outdated?: boolean;
    embedding?: Embedding | null;
    remote?: boolean | null;
    /** What the app's process does when it is asked to act on a service. */
    acts?: () => Promise<void>;
  } & Partial<Store> = {},
) {
  let setups = 0;
  let connections = 0;
  let models = 0;
  const own = { needed: !verbs.start, damaged: false, outdated };
  const props = {
    own,
    onSetup: () => setups++,
    onConnections: () => connections++,
    onModel: () => models++,
    onRemote: () => {},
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
          old: false,
          version: null,
          memory: null,
          behind: false,
          running: started[path] !== null,
          started_at: started[path],
          last_used: null,
          held: false,
          holdable: true,
          startable: true,
          act: null,
          ...(path === A && a),
        })),
        embedding,
        verbs,
      });
    if (command === "service_act") {
      acted.push(args);
      return acts();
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
          heard({
            said,
            known: true,
            model: "bge-m3-int8",
            remote,
            press: null,
          }),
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
    models: () => models,
    text: () => place.textContent,
    find: (is: (part: Part) => boolean) => place.find(is),
    has: (id: string) => !!place.find((part) => part.id === id),
    /** What the row called `name` shows. */
    row: (name: string) => {
      const row = place.find(
        (p) => has(p, "class", "row") && p.textContent.startsWith(name),
      );
      const line = row?.find((p) => /^d( |$)/.test(p.attributes.class ?? ""));
      if (!row || !line) throw new Error(`no ${name}`);
      return {
        line: line.textContent,
        warns: has(line, "class", "d w") && has(line, "role", "alert"),
        mark: line.children[0].attributes.class,
        /** Those of the menu too once it is open. What cannot be pressed is in brackets. */
        buttons: buttons(row),
      };
    },
    /** The labels of the filled buttons. */
    filled: () => {
      const found: string[] = [];
      place.find((p) => {
        if (has(p, "class", "btn p")) found.push(p.textContent);
        return false;
      });
      return found;
    },
    /** The next look at the services, which finds A changed so. */
    look: (now: Partial<Store> = {}) =>
      act(async () => {
        Object.assign(a, now);
        await vi.advanceTimersByTimeAsync(5000);
      }),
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
  expect(s.row(MODEL).line).toBe(
    "埋め込みのない記録が7件、自動追加は停止中です",
  );
  await s.focus();
  await s.click("ps-1");
  expect(s.text(), "before B has answered").not.toContain("埋め込み");
  expect(s.stores()).toEqual([A, A, B]);
  await s.asked[1].answer(missing(6));
  expect(s.text(), "a late answer of A").not.toContain("埋め込み");
  await s.asked[2].answer(missing(3));
  expect(s.row(MODEL).line).toBe(
    "埋め込みのない記録が3件、自動追加は停止中です",
  );
  await s.focus();
  expect(s.stores(), "A is followed no more").toEqual([A, A, B, B]);
});

it("shows one button for a service, and the others once its menu is open", async () => {
  const s = await opened({ [A]: 100, [B]: null }, { version: "2.7.0" });
  expect(s.row(SERVICE)).toEqual({
    line: "実行中、バージョン2.7.0",
    warns: false,
    mark: "mk running svc",
    buttons: ["停止", "…"],
  });
  expect(s.filled()).toEqual([]);
  await s.click("b-svc-stopped-0-more");
  expect(s.row(SERVICE).buttons).toEqual([
    "停止",
    "…",
    "一時停止",
    "(ログを表示)",
  ]);
  await s.click("b-svc-stopped-0");
  await s.click("b-svc-paused-0");
  expect(s.acted).toEqual([
    { verb: "pause", store: A },
    { verb: "hold", store: A },
  ]);
  // The other store's row has a menu of its own.
  await s.click("b-svc-stopped-0-more");
  await s.click("ps-1");
  expect(s.row(SERVICE).buttons).toEqual(["起動", "…"]);
  expect(s.filled()).toEqual(["起動"]);
});

it("closes an open menu when the service stops, as another item would take the place", async () => {
  const s = await opened({ [A]: 100, [B]: null });
  await s.click("b-svc-stopped-0-more");
  await s.look();
  expect(s.row(SERVICE).buttons, "nothing changed").toEqual([
    "停止",
    "…",
    "一時停止",
    "(ログを表示)",
  ]);
  await s.look({ running: false });
  expect(s.row(SERVICE).buttons).toEqual(["起動", "…"]);
  await s.click("b-svc-paused-0-more");
  expect(s.row(SERVICE).buttons).toEqual(["起動", "…", "停止", "(ログを表示)"]);
});

it("warns in the place of the line, beside the mark of the state", async () => {
  const s = await opened(
    { [A]: null, [B]: null },
    { act: { verb: "start", stage: "failed" }, held: true },
  );
  expect(s.row(SERVICE)).toEqual({
    line: "起動に失敗しました",
    warns: true,
    mark: "mk paused svc",
    buttons: ["起動"],
  });
});

it("offers nothing for a service that cannot be started for a lasting reason", async () => {
  const s = await opened(
    { [A]: null, [B]: null },
    { startable: false, holdable: false },
  );
  expect(s.row(SERVICE)).toMatchObject({ warns: false, buttons: [] });
});

it("leads to the setup from a service that takes it to be started", async () => {
  const started: Record<string, number | null> = { [A]: 100, [B]: null };
  const s = await opened(started, { verbs: neither });
  const why = "セットアップが未完了のため起動できません";
  expect(s.row(SERVICE)).toMatchObject({
    line: "実行中",
    buttons: ["一時停止"],
  });
  // It is paused: what starts it again from here is not there.
  started[A] = null;
  await s.look();
  expect(s.row(SERVICE)).toMatchObject({
    line: why,
    warns: true,
    buttons: ["セットアップを開く"],
  });
  await s.click("b-svc-way");
  expect(s.setups()).toBe(1);
  await end();
  const done = await opened(started);
  expect(done.text()).not.toContain(why);
  expect(done.has("b-svc-way")).toBe(false);
});

it("leads to the connections from a store that only an old CPersona opens", async () => {
  const s = await opened({ [A]: null, [B]: null }, { old: true });
  expect(s.text()?.split("未起動").length, "in the list").toBe(2);
  expect(s.row(SERVICE)).toMatchObject({
    line: "AIアプリのCPersonaが2.7未満のため自動で起動しません",
    warns: true,
    buttons: ["AIアプリとの接続を開く", "…"],
  });
  await s.click("b-svc-way");
  expect([s.connections(), s.setups()]).toEqual([1, 0]);
  // It can be started all the same.
  await s.click("b-svc-running-0-more");
  await s.click("b-svc-running-0");
  expect(s.acted).toEqual([{ verb: "start", store: A }]);
  await s.click("ps-1");
  expect(s.text()).not.toContain("2.7未満");
  expect(s.has("b-svc-way")).toBe(false);
});

it("shows nothing of one store for another where neither service runs", async () => {
  const s = await opened({ [A]: null, [B]: null });
  await s.asked[0].answer({ kind: "stopped" });
  expect(s.row(MODEL).line).toBe(
    "サービスが実行中でないため埋め込みの状態を確認できません",
  );
  await s.click("ps-1");
  expect(s.text()).not.toContain("埋め込みの状態を確認できません");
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
  expect(s.row(MODEL)).toEqual({
    line: "修復・追加中、残り7件です",
    warns: false,
    mark: "mk running svc",
    buttons: [],
  });
});

it("leads to the model's settings from a store that has none, and only then", async () => {
  const s = await opened({ [A]: 100, [B]: 100 });
  await s.asked[0].answer(missing(7));
  expect(s.row(MODEL).buttons).toEqual(["今すぐ追加"]);
  await s.focus();
  await s.asked[1].answer({ kind: "not_set_up" });
  expect(s.row(MODEL)).toMatchObject({
    warns: true,
    mark: "mk paused svc",
    buttons: ["モデルの設定を開く"],
  });
  await s.click("b-vec-model");
  expect([s.models(), s.added.length]).toEqual([1, 0]);
});

it("leads to the connections from a store whose service has no embedding server", async () => {
  const s = await opened({ [A]: 100, [B]: 100 });
  await s.asked[0].answer({ kind: "no_server" });
  expect(s.row(MODEL)).toMatchObject({
    warns: true,
    mark: "mk paused svc",
    buttons: ["AIアプリとの接続を開く"],
  });
  await s.click("b-vec-conn");
  expect([s.connections(), s.models(), s.added.length]).toEqual([1, 0, 0]);
});

/** The embedding server while it runs, under a CPersona that can hold and start it. */
const RUNS: Embedding = {
  running: true,
  version: "0.10.0",
  memory: null,
  held: false,
  holdable: true,
  startable: true,
  act: null,
};
const SERVER = "CEmbedding";

it("offers to pause the embedding server while it runs, and no menu", async () => {
  // All there is with a CPersona that has no command to hold it.
  const embedding = { ...RUNS, holdable: false, startable: false };
  const s = await opened(
    { [A]: 100, [B]: null },
    { embedding, acts: () => new Promise(() => {}) },
  );
  expect(s.row("CEmbedding")).toEqual({
    line: "実行中、バージョン0.10.0",
    warns: false,
    mark: "mk running svc",
    buttons: ["一時停止"],
  });
  await s.click("b-emb-stopped");
  await s.click("b-emb-stopped");
  expect(s.acted, "pressed twice").toEqual([{ verb: "pause", store: "" }]);
  expect(s.row("CEmbedding").buttons).toEqual(["(一時停止)"]);
  await end();
  const off = await opened(
    { [A]: 100, [B]: null },
    { embedding: { ...embedding, running: false } },
  );
  expect(off.row("CEmbedding")).toEqual({
    line: "待機中",
    warns: false,
    mark: "mk stopped svc",
    buttons: [],
  });
  await end();
  const act = { verb: "pause", stage: "busy" } as const;
  const busy = await opened(
    { [A]: 100, [B]: null },
    { embedding: { ...embedding, act } },
  );
  expect(busy.row("CEmbedding")).toEqual({
    line: "埋め込みの追加中のため一時停止できませんでした",
    warns: true,
    mark: "mk running svc",
    buttons: ["一時停止"],
  });
});

it("stops the embedding server only once the user agreed to what follows", async () => {
  const s = await opened({ [A]: 100, [B]: null }, { embedding: RUNS });
  expect(s.row(SERVER).buttons).toEqual(["停止", "…"]);
  await s.click("b-emb-paused");
  await s.click("b-emb-paused");
  expect(s.text(), "pressed twice").toContain("CEmbeddingを停止しますか？");
  expect(s.text()).toContain(
    "起動するまで、すべての記録先で検索はキーワード検索のみになります。新しい記憶への埋め込みの追加も停止します",
  );
  await s.click("b-emb-hold-back");
  expect(s.text()).not.toContain("しますか");
  expect(s.acted).toEqual([]);
  await s.click("b-emb-paused");
  await s.click("b-emb-hold-on");
  expect(s.acted).toEqual([{ verb: "hold", store: "" }]);
  expect(s.text()).not.toContain("しますか");
  // A pause ends with the next use, so it is not asked about, nor is a store's stop.
  await s.click("b-emb-stopped-more");
  expect(s.row(SERVER).buttons).toEqual([
    "停止",
    "…",
    "一時停止",
    "(ログを表示)",
  ]);
  await s.click("b-emb-stopped");
  await s.click("b-svc-paused-0");
  expect(s.acted.slice(1)).toEqual([
    { verb: "pause", store: "" },
    { verb: "hold", store: A },
  ]);
});

it("takes the question back once the server was stopped by another program", async () => {
  const embedding = { ...RUNS };
  const s = await opened({ [A]: 100, [B]: null }, { embedding });
  await s.click("b-emb-paused");
  Object.assign(embedding, { running: false, held: true });
  await s.look();
  expect(s.text()).not.toContain("しますか");
  // Nor does it come back by itself.
  Object.assign(embedding, { running: true, held: false });
  await s.look();
  expect(s.text()).not.toContain("しますか");
});

it("starts an embedding server that is held or waits, and has the model's row asked anew", async () => {
  const embedding = { ...RUNS, running: false, held: true };
  let over = () => {};
  const s = await opened(
    { [A]: 100, [B]: null },
    {
      embedding,
      acts: () =>
        new Promise((done) => {
          over = done;
        }),
    },
  );
  expect(s.row(SERVER)).toEqual({
    line: "停止中、起動するまで検索はキーワード検索のみです",
    warns: false,
    mark: "mk paused svc",
    buttons: ["起動"],
  });
  expect(s.filled()).toEqual(["起動"]);
  await s.asked[0].answer({ kind: "held" });
  expect(s.row(MODEL)).toEqual({
    line: "CEmbeddingが停止中のため、検索はキーワード検索のみです",
    warns: false,
    mark: "mk paused svc",
    buttons: [],
  });
  // Nor an empty place for them, which would go under the line in a narrow window.
  const model = s.find(
    (p) => has(p, "class", "row") && p.textContent.startsWith(MODEL),
  );
  expect(model?.children.length).toBe(1);
  await s.click("b-emb-running");
  expect(s.acted).toEqual([{ verb: "start", store: "" }]);
  expect(s.row(SERVER)).toMatchObject({
    line: "起動中",
    buttons: ["(起動)"],
  });
  // The hold is lifted first, and the server then takes a while to start.
  Object.assign(embedding, { held: false });
  await s.look();
  expect(s.row(SERVER).line).toBe("起動中");
  expect(s.asked.length, "not before it runs").toBe(1);
  Object.assign(embedding, { running: true, held: false });
  await act(async () => over());
  expect(s.row(SERVER).line).toBe("実行中、バージョン0.10.0");
  expect(s.asked.length).toBe(2);

  await s.asked[1].answer(missing(0));

  // One that waits can be stopped from the menu, which is asked about as well.
  Object.assign(embedding, { running: false });
  await s.look();
  expect(s.asked.length, "a wait changes nothing").toBe(2);
  expect(s.row(SERVER)).toMatchObject({
    line: "待機中",
    buttons: ["起動", "…"],
  });
  await s.click("b-emb-paused-more");
  expect(s.row(SERVER).buttons).toEqual(["起動", "…", "停止", "(ログを表示)"]);
  await s.click("b-emb-paused");
  expect(s.text()).toContain("CEmbeddingを停止しますか？");
});

it("has the model's row asked anew once a server that ran although held is started", async () => {
  const embedding = { ...RUNS, held: true };
  const s = await opened({ [A]: 100, [B]: null }, { embedding });
  await s.asked[0].answer({ kind: "held" });
  expect(s.row(SERVER)).toMatchObject({
    line: "停止の設定が残っているため一部のAIアプリで使用できません",
    warns: true,
    buttons: ["起動", "…"],
  });
  await s.look();
  expect(s.asked.length, "a look that finds it so changes nothing").toBe(1);
  // It runs before and after, so only the hold tells the two apart.
  Object.assign(embedding, { held: false });
  await s.click("b-emb-running");
  expect(s.row(SERVER).line).toBe("実行中、バージョン0.10.0");
  expect(s.asked.length).toBe(2);
  // The service has yet to notice the start.
  await s.asked[1].answer({
    ...missing(7),
    fill: "paused_backend",
  } as Said);
  expect(s.row(MODEL)).toMatchObject({ warns: false, buttons: [] });
  await s.look();
  expect(s.asked.length).toBe(3);
  await s.asked[2].answer(missing(0));
  expect(s.row(MODEL).line).toBe("埋め込み追加済み");
});

it("leads to the setup from a held embedding server only that can start", async () => {
  const embedding = { ...RUNS, running: false, held: true, startable: false };
  const s = await opened(
    { [A]: 100, [B]: null },
    { embedding, outdated: true },
  );
  expect(s.row(SERVER)).toMatchObject({
    line: "CPersonaのバージョンが古いため起動と停止ができません",
    warns: true,
    buttons: ["アップデート"],
  });
  await s.click("b-emb-way");
  expect([s.setups(), s.acted]).toEqual([1, []]);
});

it("says beside the model's name that another computer runs it", async () => {
  const tagOf = async (remote: boolean | null) => {
    const s = await opened(
      { [A]: 100, [B]: null },
      { remote, embedding: RUNS },
    );
    await s.asked[0].answer(missing(0));
    const tag = s.find((p) => has(p, "class", "ptag"));
    expect(s.text()).toContain("全記録先で共有(このPC)");
    await end();
    return tag;
  };
  const tag = await tagOf(true);
  expect(tag?.textContent).toBe("リモート");
  expect(tag?.nodeName).toBe("SPAN");
  expect(tag?.parentNode?.textContent).toBe(`${MODEL}リモート`);
  expect(tag?.attributes.title).toBe(
    "埋め込みの計算は別のコンピューター上で行われます",
  );
  for (const no of [false, null]) expect(await tagOf(no)).toBeUndefined();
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
  let over = () => {};
  const p = await opened(
    { [A]: 1, [B]: null },
    {
      behind: true,
      version: "2.6.0",
      acts: () =>
        new Promise((done) => {
          over = done;
        }),
    },
  );
  const old = {
    line: "バージョンが古いため一部機能を使用できません",
    warns: true,
    mark: "mk running svc",
    buttons: ["アップデート", "…"],
  };
  expect(p.row(SERVICE)).toEqual(old);
  const update = async () => {
    await p.click("b-svc-way");
    // Meanwhile it keeps its place, and is not pressed twice.
    await p.click("b-svc-way");
    expect(p.row(SERVICE)).toEqual({
      line: "実行中、バージョン2.6.0",
      warns: false,
      mark: "mk running svc",
      buttons: ["(アップデート)", "…"],
    });
  };
  await update();
  expect(p.acted).toEqual([{ verb: "start", store: A }]);
  expect([p.setups(), p.connections()]).toEqual([0, 0]);
  // It could not be done, and the old one still runs.
  await p.look({ act: { verb: "start", stage: "failed" } });
  await act(async () => over());
  expect(p.row(SERVICE)).toEqual({
    ...old,
    line: "アップデートに失敗しました",
  });

  await update();
  expect(p.acted.length).toBe(2);
  // The old one is gone: nothing that can be pressed takes the button's place.
  const doing = { act: { verb: "start", stage: "doing" } } as const;
  await p.look({ ...doing, running: false, behind: false, version: null });
  expect(p.row(SERVICE)).toEqual({
    line: "起動中",
    warns: false,
    mark: "mk starting svc",
    buttons: ["(起動)"],
  });
  const fresh = {
    line: "実行中、バージョン2.7.0",
    warns: false,
    mark: "mk running svc",
  };
  await p.look({ running: true, started_at: 2, version: "2.7.0" });
  expect(p.row(SERVICE)).toEqual({ ...fresh, buttons: ["(停止)", "…"] });
  await p.look({ act: null });
  await act(async () => over());
  expect(p.row(SERVICE)).toEqual({ ...fresh, buttons: ["停止", "…"] });
});

it("leads to the setup where the app's own CPersona is the older one", async () => {
  const s = await opened(
    { [A]: null, [B]: null },
    { verbs: neither, outdated: true },
  );
  expect(s.row(SERVICE)).toEqual({
    line: "CPersonaのバージョンが古いため起動と停止ができません",
    warns: true,
    mark: "mk stopped svc",
    buttons: ["アップデート"],
  });
  await s.click("b-svc-way");
  expect([s.setups(), s.connections(), s.acted]).toEqual([1, 0, []]);
  await s.look({ running: true, behind: true });
  expect(s.row(SERVICE)).toMatchObject({
    line: "バージョンが古いため一部機能を使用できません",
    buttons: ["アップデート", "…"],
  });
  await s.click("b-svc-way");
  expect([s.setups(), s.connections(), s.acted]).toEqual([2, 0, []]);
});

it("leads to the setup from an older service no CPersona is there to replace", async () => {
  const p = await opened(
    { [A]: 1, [B]: null },
    { verbs: neither, behind: true },
  );
  expect(p.row(SERVICE).buttons).toEqual(["セットアップを開く", "…"]);
  await p.click("b-svc-way");
  expect([p.setups(), p.acted.length]).toEqual([1, 0]);
});
