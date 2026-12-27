import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "./App";
import { APPS } from "./connections/apps";
import { APP_ONLY } from "./Nothing";
import { byHand, given, HOME, listed, WORK } from "./remotes/testScreen";
import { MEMORY_SCREENS, SETTINGS_SECTIONS } from "./screens";
import { begun } from "./setup/machine";
import { pickSource, sourceNow } from "./source";
import { blankPage, Part } from "./testPage";
import type { UpdateState } from "./update/commands";
import { at, idle, offers } from "./update/testState";
import { W } from "./words";

const PAGE = W.memory.page;
const REMOTE = W.remotes;

vi.hoisted(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));
const platform = vi.hoisted(() => ({
  inApp: true,
  onMac: true,
  overlaidTitleBar: false,
}));
vi.mock("./platform", () => platform);
const page = vi.hoisted(() => ({ shown: true }));
vi.mock("./useShown", () => ({ useShown: () => page.shown }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "0.1.0" }));
vi.mock("@tauri-apps/api/path", () => ({ homeDir: async () => "/h" }));
/** What hears the events of the app's process, by their names. */
const heard = vi.hoisted(
  (): Record<string, (e: { payload: unknown }) => void> => ({}),
);
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, hear: (typeof heard)[string]) => {
    heard[name] = hear;
    return () => {};
  },
}));
/** What the screens ask of the setup. */
const sent = vi.hoisted((): object[] => []);
/** What takes the place of the setup's state, where a test needs it to be open. */
const setup = vi.hoisted(() => ({ instead: {} }));
vi.mock("./setup/useSetup", async (original) => {
  const { useSetup } = await original<typeof import("./setup/useSetup")>();
  return {
    useSetup: (shown: boolean) => {
      const { state, send } = useSetup(shown);
      return {
        state: { ...state, ...setup.instead },
        send: (event: Parameters<typeof send>[0]) => {
          sent.push(event);
          send(event);
        },
      };
    },
  };
});
// What draws on a canvas, which there is none of here.
vi.mock("./background/flutedGallery", () => ({
  mountFlutedGallery: () => ({ setDark() {}, destroy() {} }),
}));
vi.mock("./agentMark", () => ({ AgentMark: () => null, useDark: () => false }));
const graph = vi.hoisted(() => ({
  centred: [] as number[],
  /** Presses the button that opens a memory on its card. */
  open: (_id: number, _from: () => unknown): void => {},
}));
vi.mock("./graph/graphView", () => ({
  mountGraph: (
    pane: Part,
    _: unknown,
    { onOpen }: { onOpen: typeof graph.open },
  ) => {
    pane.own = "a graph";
    graph.open = onOpen;
    const centre = (id: number) => graph.centred.push(id);
    return { tell() {}, search() {}, pick() {}, centre, destroy() {} };
  },
}));

const DB = "/h/s.db";
const memory = {
  id: 1,
  agent_id: "a",
  project_id: "",
  channel: "",
  timestamp: "2026-12-24T01:00:00Z",
  snippet: "a memory",
  recall_count: 0,
  locked: false,
};
const routes = (count: number): Record<string, unknown> => {
  const some = <T>(row: T) => (count ? [row] : []);
  const counted = { total: count, without_embedding: 0 };
  const times = {
    start_time: null,
    end_time: "2026-12-24T03:00:00Z",
    created_at: memory.timestamp,
  };
  return {
    overview: {
      db: DB,
      counts: {
        memories: count,
        episodes: count,
        entities: count,
        profiles: count,
      },
      span: [null, null],
      agents: some({ id: "a", count, last: memory.timestamp }),
      recent: some(memory),
      recalled: [],
    },
    memories: { total: count, rows: some(memory) },
    memory: { ...memory, content: "all of a memory", last_recalled_at: null },
    episodes: {
      total: count,
      rows: some({ ...memory, ...times }),
    },
    episode: {
      ...{ ...memory, ...times, keywords: "" },
      summary: "all of an episode",
    },
    entities: {
      total: count,
      rows: some({
        id: 1,
        name: "E",
        aliases: [],
        agent_id: "a",
        created_at: memory.timestamp,
        mentions: 0,
        relations: 0,
      }),
    },
    entity: {
      id: 1,
      name: "E",
      aliases: [],
      agent_id: "a",
      created_at: memory.timestamp,
      mentions: [],
      mentions_total: 0,
      relations: [],
      relations_total: 0,
    },
    graph: {
      view: "folder",
      total: count,
      shown: count,
      nodes: some({ id: "m1", kind: "memory", mem: 1 }),
      links: [],
    },
    state: {
      memories: counted,
      episodes: counted,
      schema: null,
      calibration: null,
    },
    health: { issues: [] },
    recalls: {
      rows: some({
        kind: "write",
        id: 1,
        at: memory.timestamp,
        tool: "store",
        via: "mcp",
        actor: { type: "Agent", id: "a", name: "" },
        agent_id: "a",
        project_id: "",
        channel: "",
        refs: ["ep:1"],
        n: 1,
        detail: { result: "stored" },
        records: {},
      }),
      next: null,
      recording: {
        recalls: false,
        writes: true,
        decided_by: "default",
        store_choice: null,
        recalls_kept: 200,
      },
      dropped: 0,
    },
    instance: { store: DB },
    "tool-surface": {
      surface: "full",
      decided_by: "store_age",
      store_choice: null,
    },
  };
};
const commands = (count: number): Record<string, unknown> => ({
  service_renew: false,
  services: {
    home: "/h",
    stores: count
      ? [{ path: DB, chosen: true, running: true, version: "2.7.0", act: null }]
      : [],
    embedding: null,
    verbs: { hold: true, start: true },
  },
  vectors: { said: { kind: "silent" }, known: false, model: null, press: null },
  connections_status: APPS.map(({ id }) => ({ id, present: false })),
  remotes: { servers: [], unread: [] },
  provision_state: {
    state: { state: "ready", version: "2.7.0" },
    running: null,
    cpersona: "2.7.0",
    python: "3.13",
  },
  setup_store: { path: DB, home: "/h" },
  general: { login: true, icon: true },
  computer: { system: "macOS", version: "27.0", arch: "aarch64" },
  embedding_status: {
    state: "ready",
    model: "m",
    dir: "/h/m",
    received: 1,
    offer: null,
    verified_at: null,
    running: null,
    failure: null,
  },
  terminal_command: { finds: "ours", at: null, added: false, set_up: true },
  update_state: idle(),
  update_after: null,
  update_draft: null,
  update_setup: null,
});

/** What the app's process finds before the first setup, where an AI app has a CPersona of
 *  its own, so that the setup leaves the screens to the user. No service runs. */
const NOT_SET_UP: Record<string, unknown> = {
  ...commands(0),
  connections_status: APPS.map(({ id }, i) => ({
    id,
    present: i === 0,
    other: i === 0,
  })),
  provision_state: {
    state: { state: "not_set_up" },
    running: null,
    cpersona: "2.7.0",
    python: "3.13",
  },
  terminal_command: {
    finds: "nothing",
    at: null,
    by: null,
    added: false,
    place: null,
    line: null,
    set_up: false,
  },
};

/** How the app's process and the service answer. */
type World =
  "is not set up" | "answers" | "holds nothing" | "fails" | "keeps silent";
const asked: string[] = [];
/** What answers otherwise than in that world, by its route or command. */
let instead: Record<string, unknown> = {};
const refusal = { kind: "http", status: 500, message: "no" };
async function answer(world: World, command: string, said?: unknown) {
  const count = world === "answers" ? 1 : 0;
  const route =
    command === "api_get" ? (said as { route: string }).route : null;
  asked.push(route ?? command);
  if ((route ?? command) in instead) return instead[route ?? command];
  if (world === "keeps silent") return new Promise(() => {});
  if (world === "is not set up") {
    if (route) throw { kind: "unreachable", message: "" };
    if (command in NOT_SET_UP) return NOT_SET_UP[command];
    throw refusal;
  }
  const known = route ? routes(count)[route] : commands(count)[command];
  if (world === "fails" || known === undefined) throw refusal;
  return known;
}

let end = async () => {};
beforeEach(() => {
  asked.length = 0;
  instead = {};
  sent.length = 0;
  setup.instead = {};
  page.shown = true;
  platform.inApp = true;
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () =>
    Object.assign(new EventTarget(), { matches: false }),
  );
  const blank = blankPage();
  Object.assign(blank.page, {
    body: {},
    documentElement: { style: { setProperty() {} } },
  });
  vi.stubGlobal("window", blank.window);
  vi.stubGlobal("document", blank.page);
  vi.stubGlobal("getComputedStyle", () => ({ color: "rgb(0, 0, 0)" }));
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const none: Part[] = [];
  Object.assign(Part.prototype, {
    querySelector: () => null,
    querySelectorAll: () => none,
    select() {},
    value: "",
    setSelectionRange() {},
  });
});
afterEach(async () => {
  await end();
  Reflect.deleteProperty(Part.prototype, "querySelector");
  Reflect.deleteProperty(Part.prototype, "querySelectorAll");
  Reflect.deleteProperty(Part.prototype, "select");
  Reflect.deleteProperty(Part.prototype, "value");
  Reflect.deleteProperty(Part.prototype, "setSelectionRange");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function app(world: World) {
  vi.mocked(invoke).mockImplementation(((command: string, said: unknown) =>
    answer(world, command, said)) as typeof invoke);
  // A browser's screens read the same routes over HTTP.
  vi.stubGlobal("fetch", async (url: string) => {
    const [, route] = /v1\/([a-z-]+)/.exec(url) ?? [];
    return answer(world, "api_get", { route }).then(
      (body) => ({ ok: true, json: async () => body }),
      () => ({ ok: false, status: 500, json: async () => ({ error: "no" }) }),
    );
  });
  const place = new Part("DIV", document);
  const root = createRoot(place as never);
  const draw = () => act(async () => root.render(createElement(App)));
  // What a screen waits for, and then what it shows only after a while.
  const settle = () => act(async () => vi.advanceTimersByTimeAsync(1000));
  await draw();
  await settle();
  end = async () => {
    await act(async () => root.unmount());
    end = async () => {};
  };
  return {
    draw,
    settle,
    open: async (...ids: string[]) => {
      for (const id of ids) {
        const target = place.find((p) => p.id === id);
        if (!target) throw new Error(`no ${id}`);
        target.focus();
        await act(async () => {
          for (const hear of place.listeners) hear({ type: "click", target });
        });
      }
      await settle();
    },
    press: async (target: Part | undefined) => {
      if (!target) throw new Error("not there");
      await act(async () => {
        for (const hear of place.listeners) hear({ type: "click", target });
      });
      await settle();
    },
    type: (id: string, value: string) => {
      const field = place.find((p) => p.id === id);
      if (!field) throw new Error(`no ${id}`);
      Object.assign(field, { value });
    },
    /** As a user types it into a field that React keeps. */
    write: (id: string, value: string) => {
      const field = place.find((p) => p.id === id) as Part;
      const key = Object.keys(field).find((k) => k.startsWith("__reactProps$"));
      const given = (field as unknown as Record<string, object>)[key ?? ""];
      const { onChange } = given as { onChange: (e: object) => void };
      return act(async () => onChange({ target: { value } }));
    },
    /** The first element with the class `name`. */
    part: (name: string) =>
      place.find((p) => p.attributes.class?.split(" ").includes(name)),
    text: (id: string) => place.find((p) => p.id === id)?.textContent,
    has: (id: string) => !!place.find((p) => p.id === id),
    find: (id: string) => place.find((p) => p.id === id) as Part,
    /** The side list's headings and items. */
    side: () => place.find((p) => p.attributes.class === "sd")?.children ?? [],
    /** What has the keyboard, if that is still in the page. */
    focused: () => {
      const { activeElement: on } = document as unknown as {
        activeElement?: Part;
      };
      return on?.isConnected ? on : null;
    },
    /** The link that was pressed is gone, and the keyboard goes on from the main pane it
     *  led to, not from the start of the page. */
    keepsKeyboard: () => {
      const main = place.find((p) => p.nodeName === "MAIN");
      const { activeElement } = document as unknown as { activeElement?: Part };
      expect(activeElement === main).toBe(true);
    },
    heading: () => place.find((p) => p.nodeName === "H1")?.textContent,
    /** What the main pane says besides its heading. */
    says: () => {
      const main = place.find((p) => p.nodeName === "MAIN");
      const heading = main?.find((p) => p.nodeName === "H1");
      const all = main?.textContent ?? "";
      return heading ? all.replace(heading.textContent, "") : all;
    },
  };
}

/** What an item's icon is drawn with, and where; null where it has none. */
const drawing = (item: Part): string | null => {
  const svg = item.find((p) => p.nodeName === "svg");
  return svg
    ? JSON.stringify(svg.children.map((s) => [s.nodeName, s.attributes]))
    : null;
};

const PLACES = [
  ...MEMORY_SCREENS.flatMap((e) =>
    "id" in e ? [["nv-mem", `msub-${e.id}`]] : [],
  ),
  ["nv-conn"],
  ["nv-proc"],
  ...SETTINGS_SECTIONS.flatMap((e) =>
    "id" in e ? [["nv-set", `sec-${e.id}`]] : [],
  ),
];

it.each<[World, boolean]>([
  // First, as the page's one setup looks no more once it has found CPersona to work.
  ["is not set up", true],
  ["answers", true],
  ["holds nothing", true],
  ["fails", true],
  ["keeps silent", true],
  ["answers", false],
  ["fails", false],
])(
  "has no screen that is only its heading: %s, in the app: %s",
  async (world, inApp) => {
    platform.inApp = inApp;
    const a = await app(world);
    expect(PLACES.length).toBe(18);
    // The world is the one it says.
    expect(!!a.text("nv-setup")).toBe(world === "is not set up");
    const blank: string[] = [];
    for (const ids of PLACES) {
      await a.open(...ids);
      const id = ids[ids.length - 1];
      if (!a.says().trim()) blank.push(id);
    }
    expect(blank).toEqual([]);
  },
);

it("calls the screen of what was done to the store 履歴", async () => {
  const a = await app("answers");
  expect(a.text("msub-history")).toBe("履歴");
  await a.open("nv-mem", "msub-history");
  expect(a.heading()).toBe("履歴");
});

it("runs the store's check once for the visits of one opening of the window", async () => {
  const a = await app("answers");
  const checks = () => asked.filter((r) => r === "health").length;
  expect(checks()).toBe(0);
  await a.open("msub-health");
  await a.open("msub-list");
  await a.open("nv-proc");
  await a.open("nv-mem", "msub-health");
  expect(checks()).toBe(1);
  page.shown = false;
  await a.draw();
  page.shown = true;
  await a.draw();
  await a.settle();
  expect(checks()).toBe(2);
});

it("shows the memories of a talk with an AI app when the user comes back from it", async () => {
  instead.overview = routes(0).overview;
  const a = await app("answers");
  expect(a.heading()).toBe("記憶なし");
  const reads = () => asked.filter((r) => r === "overview").length;
  const before = reads();
  await a.open("nv-set");
  window.dispatchEvent(new Event("focus"));
  await a.settle();
  expect(reads()).toBe(before);
  await a.open("nv-mem");
  expect(reads()).toBe(before + 1);
  expect(a.heading()).toBe("記憶なし");
  instead.overview = routes(1).overview;
  window.dispatchEvent(new Event("focus"));
  await a.settle();
  expect(a.heading()).toBe("概要");
});

it("shows the store's state where the store's memories cannot be read, and else says why", async () => {
  const a = await app("answers");
  const fails = { kind: "http", status: 500, message: "no such table" };
  let error: object = fails;
  vi.mocked(invoke).mockImplementation((async (
    command: string,
    said: unknown,
  ) => {
    if ((said as { route?: string })?.route === "overview") throw error;
    return answer("answers", command, said);
  }) as typeof invoke);
  const again = async () => {
    page.shown = false;
    await a.draw();
    page.shown = true;
    await a.draw();
    await a.settle();
  };
  await a.open("msub-health");
  await again();
  expect(a.heading()).toBe("記録先の状態");
  await a.open("msub-list");
  expect(a.says()).toContain("no such table");
  error = { kind: "unreachable", message: "" };
  await again();
  await a.open("msub-health");
  expect(a.heading()).toBe("CPersonaサービスに接続できません");
});

it("says in a browser which of the settings are the app's alone", async () => {
  platform.inApp = false;
  const a = await app("answers");
  const only: string[] = [];
  for (const [nav, section] of PLACES.filter(([nav]) => nav === "nv-set")) {
    await a.open(nav, section);
    if (a.says() === APP_ONLY) only.push(section);
  }
  expect(only).toEqual(["sec-general", "sec-cpersona", "sec-update"]);
});

it("goes from a store without a model to the settings of the model", async () => {
  const said = { kind: "not_set_up" };
  instead.vectors = { said, known: true, model: null, press: null };
  const a = await app("answers");
  await a.open("nv-proc", "b-vec-model");
  expect(a.heading()).toBe("埋め込みモデル");
  a.keepsKeyboard();
});

it("goes from the records without a vector to the process screen", async () => {
  const lacking = { total: 1, without_embedding: 1 };
  instead.state = { ...(routes(1).state as object), memories: lacking };
  const a = await app("answers");
  await a.open("msub-health");
  await a.open("b-hl-process");
  expect(a.heading()).toBe("プロセス");
});

it("opens the setup from the connections where that is what is missing", async () => {
  instead.connections_status = APPS.map(({ id }) => ({
    id,
    present: true,
    blocked: "not_set_up",
  }));
  const a = await app("answers");
  await a.open("nv-conn", `b-su-${APPS[0].id}`);
  expect(sent).toEqual([{ type: "enter" }]);
});

it("leads from the setup to where a CPersona on another computer is registered", async () => {
  setup.instead = { open: true, step: 1 };
  const a = await app("answers");
  await a.open("b-setup-remote");
  expect(sent).toEqual([{ type: "leave" }]);
  setup.instead = {};
  await a.draw();
  await a.settle();
  expect([a.heading(), a.has("b-rs-look")]).toEqual([REMOTE.add.title, true]);
});

it("keeps the keyboard on the screen that is read again", async () => {
  const a = await app("fails");
  await a.open("b-retry");
  const main = a.focused();
  expect(main?.nodeName).toBe("MAIN");
  expect(main?.textContent).toContain("データの読み込みに失敗しました");
});

it("leaves a page of the history for its list when the history is chosen again", async () => {
  const a = await app("answers");
  await a.open("nv-mem", "msub-history", "hi-write-1");
  expect(a.text("b-hi-back")).toBeTruthy();
  await a.open("msub-history");
  expect(a.text("b-hi-back")).toBeUndefined();
  expect(a.heading()).toBe("履歴");
});

/** A row of the screen that opens the memory. */
const opens = (a: Awaited<ReturnType<typeof app>>) => a.part("or");

it("opens a memory over the list and the overview, and closes it with them", async () => {
  const a = await app("answers");
  for (const [screen, name] of [
    ["msub-overview", PAGE.to.overview],
    ["msub-list", PAGE.to.list],
  ]) {
    await a.open(screen);
    const under = a.part("or");
    asked.length = 0;
    await a.press(opens(a));
    expect(a.text("b-mem-back")).toBe(name);
    expect(a.part("mp-text")?.textContent).toBe("all of a memory");
    await a.open("b-mem-back");
    expect(a.has("b-mem-back")).toBe(false);
    expect(opens(a)).toBe(under);
    expect(a.focused()).toBe(under);
    expect(asked).not.toContain("memories");
    // The same screen chosen again, and another view.
    await a.press(opens(a));
    await a.open(screen);
    expect(a.has("b-mem-back")).toBe(false);
    expect(a.focused()?.id).toBe(screen);
    await a.press(opens(a));
    await a.open("nv-proc");
    await a.open("nv-mem");
    expect(a.has("b-mem-back")).toBe(false);
  }
});

it("goes from a memory to the graph with it in the middle, and opens it from there", async () => {
  const a = await app("answers");
  graph.centred.length = 0;
  await a.open("msub-list");
  await a.press(opens(a));
  await a.open("b-mem-graph");
  expect(a.has("b-mem-back")).toBe(false);
  expect(a.side().find((p) => p.attributes["aria-current"])?.id).toBe(
    "msub-network",
  );
  expect(graph.centred).toEqual([1]);
  const card = a.part("nd-pane") as Part;
  asked.length = 0;
  await act(async () => graph.open(1, () => card));
  await a.settle();
  expect(a.text("b-mem-back")).toBe(PAGE.to.network);
  await a.open("b-mem-graph");
  expect(a.has("b-mem-back")).toBe(false);
  expect(graph.centred).toEqual([1, 1]);
  // The same graph, which was not read again.
  expect(a.part("nd-pane")).toBe(card);
  expect(asked.filter((r) => r === "memories")).toEqual([]);
  // Seen anew, it does not go back to that memory.
  await a.open("msub-network");
  await a.open("msub-list", "msub-network");
  expect(graph.centred).toEqual([1, 1]);
});

it("closes a memory for the results of a search, and names them on the next", async () => {
  instead.search = { total: 1, rows: [memory] };
  const a = await app("answers");
  await a.open("msub-list");
  await a.press(opens(a));
  await a.open("nv-search");
  expect(a.has("b-mem-back")).toBe(true);
  a.type("fsq", "login");
  await a.open("fsgo");
  expect(a.has("b-mem-back")).toBe(false);
  await a.press(opens(a));
  expect(a.text("b-mem-back")).toBe(PAGE.to.search);
});

it("leaves a memory open as the Escape key closes the bar over it", async () => {
  instead.search = { total: 1, rows: [memory] };
  const a = await app("answers");
  await a.open("msub-list");
  await a.press(opens(a));
  const key = async (more: object) => {
    const e = Object.assign(new Event("keydown", { cancelable: true }), more);
    await act(async () => document.dispatchEvent(e));
    await a.settle();
  };
  await key({ key: "k", metaKey: true });
  expect(a.focused()?.id).toBe("fsq");
  await key({ key: "Escape" });
  expect(a.has("b-mem-back")).toBe(true);
  // Closed, the bar gives the keyboard back, and the key is the page's.
  await key({ key: "k", metaKey: true });
  expect(a.focused()).toBe(a.part("mp-in"));
  await key({ key: "Escape" });
  expect(a.has("b-mem-back")).toBe(false);
});

it("opens an episode over their list and over the results of a search", async () => {
  instead.search = { total: 1, rows: [memory] };
  const a = await app("answers");
  await a.open("msub-episodes");
  const under = opens(a);
  // When the conversation ended, not when it was stored, on its page too.
  expect(under?.textContent).toContain("12-24 12:00");
  asked.length = 0;
  await a.press(under);
  expect(a.part("mp-by")?.textContent).toContain("2026-12-24 12:00");
  expect(asked).toEqual(["episode"]);
  expect(a.text("b-mem-back")).toBe(PAGE.to.episodes);
  expect(a.part("mp-text")?.textContent).toBe("all of an episode");
  await a.open("b-mem-back");
  expect(opens(a)).toBe(under);
  expect(a.focused()).toBe(under);
  await a.press(opens(a));
  await a.open("msub-episodes");
  expect(a.has("b-mem-back")).toBe(false);
  await a.press(opens(a));
  await a.open("nv-search");
  a.type("fsq", "login");
  await a.open("fsgo");
  expect(a.has("b-mem-back")).toBe(false);
  await a.press(opens(a));
  expect(a.text("b-mem-back")).toBe(PAGE.to.search);
  expect(a.part("mp-text")?.textContent).toBe("all of an episode");
});

it("reads a memory again as the window is opened again", async () => {
  const a = await app("answers");
  await a.open("msub-list");
  await a.press(opens(a));
  asked.length = 0;
  page.shown = false;
  await a.draw();
  expect(a.has("b-mem-back")).toBe(false);
  page.shown = true;
  await a.draw();
  await a.settle();
  expect(a.has("b-mem-back")).toBe(true);
  expect(asked).toContain("memory");
});

it("shows each side list's screens under their headings", async () => {
  const a = await app("answers");
  const side = () => a.side().map((part) => part.textContent);
  await a.open("nv-set");
  expect(side()).toEqual([
    "アプリ",
    ...["一般", "グラフビュー", "外部通信"],
    "記憶",
    ...["CPersona", "埋め込みモデル"],
    "サポート",
    ...["アップデート", "不具合報告", "このアプリについて"],
  ]);
  await a.open("nv-conn");
  expect(side()).toEqual([
    "AIアプリ",
    `すべて${APPS.length}`,
    "接続済み0",
    `未接続${APPS.length}`,
    "リモートサーバー",
    "リモートを追加",
  ]);
  // Each with an icon that no other one of its list has.
  for (const view of ["nv-mem", "nv-conn", "nv-set"]) {
    await a.open(view);
    const items = a.side().filter((part) => part.nodeName === "BUTTON");
    const icons = items.map((part) => drawing(part));
    expect(icons).not.toContain(null);
    expect(new Set(icons).size).toBe(items.length);
  }
});

it("marks the settings' section that is shown, which is the first one at first", async () => {
  const a = await app("answers");
  const marked = () =>
    a.side().flatMap((p) => (p.attributes["aria-current"] ? [p.id] : []));
  await a.open("nv-set");
  expect([a.heading(), marked()]).toEqual(["一般", ["sec-general"]]);
  await a.open("sec-model");
  expect([a.heading(), marked()]).toEqual(["埋め込みモデル", ["sec-model"]]);
});

const tellUpdate = (now: UpdateState) =>
  act(async () => heard.update({ payload: now }));

it("has one button for what can be updated, the app before CPersona", async () => {
  setup.instead = { outdated: true, works: true };
  const a = await app("answers");
  const buttons = () => [a.has("nv-update"), a.has("nv-setup")];
  expect(buttons()).toEqual([false, true]);
  await tellUpdate(offers());
  expect(buttons()).toEqual([true, false]);
  expect(a.text("nv-update")).toBe("アップデート");
  // While a setup is at work the update waits for it, and the button is the way back to it.
  const run = begun({ apps: [], agreed: false, update: true });
  setup.instead = { outdated: true, works: true, run };
  await a.draw();
  expect(buttons()).toEqual([false, true]);
  // One that stopped keeps nobody from the version that may mend it.
  const problem = { reason: "network", detail: "" };
  const rows = { ...run.rows, python: { at: "failed", problem } };
  setup.instead = { outdated: true, works: true, run: { ...run, rows } };
  await a.draw();
  expect(buttons()).toEqual([true, false]);
  setup.instead = {};
  await tellUpdate(idle());
  expect(buttons()).toEqual([false, false]);
});

it("updates the app by the button and by the icon's menu, and shows how far that is", async () => {
  const going = at({
    kind: "downloading",
    version: "2.7.1",
    done: 5e6,
    total: 20e6,
  });
  for (const from of ["the button", "the menu"]) {
    instead.update_state = offers();
    instead.update_press = offers();
    const a = await app("answers");
    expect(asked).not.toContain("update_press");
    if (from === "the button") await a.open("nv-update");
    else await act(async () => heard["update-press"]({ payload: null }));
    await a.settle();
    expect(asked.filter((what) => what === "update_press")).toHaveLength(1);
    expect(a.heading()).toBe("アップデート");
    await tellUpdate(going);
    expect(a.says()).toContain("ダウンロード中(5 / 20 MB)");
    // The button stays, for who went elsewhere.
    expect(a.has("nv-update")).toBe(true);
    await end();
    asked.length = 0;
  }
});

it("leaves the setup's screens for the update asked for in the icon's menu, and agrees to nothing unseen", async () => {
  const run = begun({ apps: [], agreed: false });
  const rows = Object.fromEntries(
    Object.keys(run.rows).map((row) => [row, { at: "done" }]),
  );
  for (const [state, type] of [
    [{ step: 2 }, "leave"],
    [{ step: 4, run }, "leave"],
    // Its last screen was seen.
    [{ step: 4, run: { ...run, rows } }, "finish"],
  ] as const) {
    instead.update_state = offers();
    setup.instead = { open: true, ...state };
    const a = await app("answers");
    sent.length = 0;
    await act(async () => heard["update-press"]({ payload: null }));
    expect(sent).toEqual([{ type }]);
    expect(asked).not.toContain("update_press");
    setup.instead = {};
    await a.draw();
    expect([a.heading(), a.has("b-upd-set")]).toEqual(["アップデート", true]);
    await a.open("b-upd-set");
    expect(asked).toContain("update_press");
    await end();
    asked.length = 0;
  }
});

it("goes on with CPersona's update only after one of the app went in", async () => {
  const updated = { type: "updated" };
  for (const [after, goesOn] of [
    [null, false],
    [{ to: "2.7.0", went_in: true }, true],
    [{ to: "2.7.1", went_in: false }, false],
  ] as const) {
    instead.update_after = after;
    sent.length = 0;
    const a = await app("answers");
    expect(sent.some((e) => (e as typeof updated).type === "updated")).toBe(
      goesOn,
    );
    expect(asked.filter((what) => what === "update_after")).toHaveLength(1);
    expect(a.has("b-upd-open")).toBe(after?.went_in === false);
    await end();
    asked.length = 0;
  }
});

it("says once over the memories that the app could not be updated, and in the settings", async () => {
  instead.update_after = { to: "2.7.1", went_in: false };
  const a = await app("answers");
  const said = W.update.notDone("2.7.1");
  expect(a.part("note1")?.textContent).toBe(said + W.update.open);
  await a.open("msub-list");
  expect(a.has("b-upd-open")).toBe(true);
  await a.open("b-upd-open");
  expect([a.heading(), a.says().includes(said)]).toEqual([
    "アップデート",
    true,
  ]);
  a.keepsKeyboard();
  await a.open("nv-mem");
  expect(a.has("b-upd-open")).toBe(false);
  await end();
  // Whoever went elsewhere has seen it as well.
  const b = await app("answers");
  await b.open("nv-proc", "nv-mem");
  expect(b.has("b-upd-open")).toBe(false);
});

/** What the app's process was told that the page holds. */
const toldOf = (what: "draft" | "setup") =>
  vi
    .mocked(invoke)
    .mock.calls.filter(([command]) => command === `update_${what}`)
    .map(([, said]) => (said as { held: boolean }).held);

it("keeps saying so while the app looks by itself, until the user has seen it", async () => {
  instead.update_after = { to: "2.7.1", went_in: false };
  instead.update_state = at({ kind: "checking" });
  const a = await app("answers");
  expect(a.has("b-upd-open")).toBe(true);
  instead.update_state = offers();
  await tellUpdate(offers());
  expect(a.has("b-upd-open")).toBe(true);
  await a.open("b-upd-open");
  const said = W.update.notDone("2.7.1");
  expect(a.says()).toContain(said);
  // The next press is another update.
  instead.update_press = offers();
  await a.open("b-upd-set");
  expect(a.says()).not.toContain(said);
});

it("leaves the screen as it is when that comes over it or goes", async () => {
  const after = byHand<unknown>();
  instead.update_after = after.promise;
  const a = await app("answers");
  await a.open("msub-list", "b-wr-open");
  await a.write("wr-text", "begun");
  const field = a.find("wr-text");
  const same = () => a.find("wr-text") === field && a.focused() === field;
  field.focus();
  after.answer({ to: "2.7.1", went_in: false });
  await a.settle();
  expect([a.has("b-upd-open"), same()]).toEqual([true, true]);
  // The user asks for it anew from elsewhere, and it is told of no more.
  instead.update_press = offers();
  await tellUpdate(offers());
  await a.open("nv-update", "nv-mem", "msub-list");
  expect(a.has("b-upd-open")).toBe(false);
});

it("tells the app's process of the setup while the user chooses at its steps", async () => {
  vi.mocked(invoke).mockClear();
  const a = await app("answers");
  // A page before this one can have been at them.
  expect(toldOf("setup")).toEqual([false]);
  for (const step of [1, 2, 3]) {
    setup.instead = { open: true, step };
    await a.draw();
  }
  expect(toldOf("setup")).toEqual([false, true]);
  // Between two jobs of its run as well, which the process does not know of.
  const run = begun({ apps: [], agreed: false });
  setup.instead = { open: true, step: 4, run };
  await a.draw();
  setup.instead = { run };
  await a.draw();
  expect(toldOf("setup")).toEqual([false, true]);
  setup.instead = {};
  await a.draw();
  expect(toldOf("setup")).toEqual([false, true, false]);
});

it("tells the app's process of a memory that is begun, until it is saved or its text is gone", async () => {
  const a = await app("answers");
  const told = () => toldOf("draft");
  vi.mocked(invoke).mockClear();
  await a.open("msub-list", "b-wr-open");
  await a.write("wr-text", " ");
  expect(told()).toEqual([]);
  await a.write("wr-text", "new");
  await a.write("wr-text", "newer");
  expect(told()).toEqual([true]);
  // It is kept when its field is closed, and when another screen is shown.
  await a.open("b-wr-leave", "nv-set");
  expect(told()).toEqual([true]);
  await a.open("nv-mem", "b-wr-open");
  await a.write("wr-text", "");
  expect(told()).toEqual([true, false]);
  await a.write("wr-text", "new");
  instead.memory_make = { is: "saved", id: 2, locked: false, shortened: false };
  await a.open("b-wr-save");
  expect(told()).toEqual([true, false, true, false]);
});

it("shows what was begun where its field is not, so that an update can go on without it", async () => {
  const a = await app("answers");
  await a.open("msub-list", "b-wr-open");
  await a.write("wr-text", "begun");
  const waits = (what: UpdateState["stage"]["kind"]) =>
    at({ kind: what, version: "2.7.1", waits: ["draft"] } as never);
  instead.update_state = waits("available");
  await a.open("nv-set", "sec-update");
  // The user can go to the field, and save it there.
  expect(a.has("b-upd-draft")).toBe(false);
  // Then the memories cannot be read any more, and the field is gone with them.
  const gone = Promise.reject(refusal);
  gone.catch(() => {});
  instead.overview = gone;
  page.shown = false;
  await a.draw();
  page.shown = true;
  await a.draw();
  await a.open("nv-mem");
  expect([a.has("b-wr-open"), a.has("b-retry")]).toEqual([false, true]);
  await a.open("nv-set");
  expect(a.says()).toContain(`${W.update.draft}begun${W.update.clearDraft}`);
  await tellUpdate(waits("waiting"));
  expect(a.has("b-upd-draft")).toBe(true);
  // It is nobody's concern while the update waits for something else, or for nothing.
  await tellUpdate(offers());
  expect(a.has("b-upd-draft")).toBe(false);
  await tellUpdate(waits("available"));
  vi.mocked(invoke).mockClear();
  await a.open("b-upd-draft");
  expect([toldOf("draft"), a.has("b-upd-draft")]).toEqual([[false], false]);
});

it("says at its start that no memory is begun, as a page before it can have had one", async () => {
  vi.mocked(invoke).mockClear();
  await app("answers");
  expect(invoke).toHaveBeenCalledWith("update_draft", { held: false });
  await end();
  platform.inApp = false;
  vi.mocked(invoke).mockClear();
  await app("answers");
  expect(invoke).not.toHaveBeenCalled();
});

it("has no memory begun while the app is being replaced", async () => {
  const a = await app("answers");
  await a.open("msub-list");
  await tellUpdate(at({ kind: "installing", version: "2.7.1" }));
  await a.open("b-wr-open");
  expect(a.has("wr-text")).toBe(false);
  // One that did not go in leaves the app as it was.
  const failed = { kind: "failed", version: "2.7.1", reason: "write" } as const;
  await tellUpdate(at(failed));
  await a.open("b-wr-open");
  const field = () => given(a.find("wr-text")).readOnly;
  expect(field()).toBe(false);
  await tellUpdate(at({ kind: "installing", version: "2.7.1" }));
  expect(field()).toBe(true);
});

it("goes from the history to the setting that has recalls recorded", async () => {
  const a = await app("answers");
  await a.open("nv-mem", "msub-history", "b-hi-recording");
  expect(a.heading()).toBe("CPersona");
  expect(a.has("sw-recalls")).toBe(true);
  a.keepsKeyboard();
});

it("offers that setting neither in a browser nor where the service has none", async () => {
  const history = routes(1).recalls as object;
  for (const [inApp, recording] of [
    [false, (history as { recording: object }).recording],
    [true, { recalls: false, writes: true }],
  ] as const) {
    platform.inApp = inApp;
    instead.recalls = { ...history, recording };
    const a = await app("answers");
    await a.open("nv-mem", "msub-history");
    expect(a.says()).toContain(W.history.recallsOff);
    expect(a.has("b-hi-recording")).toBe(false);
    await end();
  }
});

/** The app at the screen that adds a server, whose sign-in in the browser is waited for. */
async function signingIn() {
  const signedIn = byHand<unknown>();
  instead.remote_probe = {
    base_url: HOME.base_url,
    host: HOME.host,
    host_in_script: null,
    sign_in: "oauth",
    issuer: HOME.issuer,
    client_id_needed: false,
    may_register_again: false,
  };
  instead.remote_add = signedIn.promise;
  const a = await app("answers");
  const send = async () => {
    const form = a.part("rs-form") as Part;
    const { onSubmit } = given(form) as { onSubmit: (e: object) => void };
    await act(async () => onSubmit({ preventDefault() {} }));
    await a.settle();
  };
  await a.open("nv-conn", "cf-add");
  await send();
  await send();
  expect(a.says()).toContain(REMOTE.signIn.waiting);
  return {
    ...a,
    end: async () => {
      instead.remotes = listed(HOME);
      signedIn.answer(HOME);
      await a.settle();
    },
  };
}
const marked = (a: Awaited<ReturnType<typeof app>>) =>
  a.side().flatMap((p) => (p.attributes["aria-current"] ? [p.id] : []));

it("opens the screen of a server once it was added, beside its row", async () => {
  const a = await signingIn();
  await a.end();
  expect([a.heading(), marked(a)]).toEqual(["Home", [`cf-${HOME.id}`]]);
  expect(a.text(`cf-${HOME.id}`)).toBe(`Home${REMOTE.standing.good}`);
});

it("stays where the user went while a sign-in was waited for", async () => {
  const a = await signingIn();
  await a.open("cf-off");
  await a.end();
  expect([a.heading(), marked(a)]).toEqual(["AIアプリとの接続", ["cf-off"]]);
  // It was signed in to all the same.
  expect(a.has(`cf-${HOME.id}`)).toBe(true);
  await end();
  instead = {};
  const b = await signingIn();
  await b.open("nv-set");
  await b.end();
  expect(b.heading()).toBe("一般");
});

it("says nothing of one server on the screen of another", async () => {
  const checked = byHand<unknown>();
  instead.remotes = listed(HOME, WORK);
  instead.remote_check = checked.promise;
  const a = await app("answers");
  await a.open("nv-conn", `cf-${HOME.id}`, "b-rs-check");
  expect(a.says()).toContain(REMOTE.server.doing.check);
  await a.open(`cf-${WORK.id}`);
  const before = a.says();
  expect(before).not.toContain(REMOTE.server.doing.check);
  checked.answer(HOME);
  await a.settle();
  expect([a.heading(), a.says()]).toEqual(["Work", before]);
});

it("reads the list of servers as the connections open and the user comes back, and asks no server", async () => {
  instead.remotes = listed(HOME);
  const a = await app("answers");
  const reads = () => asked.filter((r) => r === "remotes").length;
  const back = async () => {
    window.dispatchEvent(new Event("focus"));
    await a.settle();
  };
  asked.length = 0;
  await back();
  expect(reads()).toBe(0);
  await a.open("nv-conn");
  expect(reads()).toBe(1);
  // What AI apps use the server can have been changed on the first screen.
  await a.open(`cf-${HOME.id}`);
  expect(reads()).toBe(2);
  await back();
  expect(reads()).toBe(3);
  // Not by a clock either.
  await act(async () => vi.advanceTimersByTimeAsync(600_000));
  expect(reads()).toBe(3);
  expect(asked.filter((r) => r.startsWith("remote_"))).toEqual([]);
});

it("goes from a server to its memories, and from one that was removed to the AI apps", async () => {
  instead.remotes = listed(HOME);
  const a = await app("answers");
  await a.open("nv-conn", `cf-${HOME.id}`, "b-rs-open");
  expect(a.heading()).toBe("概要");
  expect(sourceNow()).toEqual({ kind: "remote", id: HOME.id });
  await a.open("nv-conn");
  expect(a.heading()).toBe("Home");
  instead.remote_remove = { removed: true, apps: [] };
  instead.remotes = listed();
  await a.open("b-rs-remove");
  expect([a.heading(), marked(a)]).toEqual(["AIアプリとの接続", ["cf-all"]]);
  expect(sourceNow()).toEqual({ kind: "local" });
  pickSource({ kind: "local" });
});

it("does not call a server removed that only a later version of the app can read", async () => {
  instead.remotes = { servers: [WORK], unread: [HOME.id] };
  instead.connections_status = APPS.map(({ id }, i) => ({
    ...{ id, present: true, ours: i === 0, blocked: null },
    uses: i === 0 ? { kind: "remote", id: HOME.id } : null,
  }));
  const a = await app("answers");
  await a.open("nv-conn");
  expect(a.says()).toContain(REMOTE.apps.needsNewer);
  expect(a.says()).not.toContain(REMOTE.apps.gone);
  expect(a.says()).not.toContain(REMOTE.apps.reasons.gone);
});

it("offers no server in a browser", async () => {
  platform.inApp = false;
  const a = await app("answers");
  await a.open("nv-conn");
  expect(a.side().map((part) => part.textContent)).toEqual([
    "AIアプリ",
    "すべて",
    "接続済み",
    "未接続",
  ]);
});

it("has a memory written, and its lock turned, on this computer in the app alone", async () => {
  const writes = async (to: "here" | "in a browser" | "on a server") => {
    platform.inApp = to !== "in a browser";
    instead.remotes = to === "on a server" ? listed(HOME) : listed();
    const a = await app("answers");
    if (to === "on a server")
      await a.open("nv-conn", `cf-${HOME.id}`, "b-rs-open");
    await a.open("msub-list");
    expect(a.says()).toContain("a memory");
    const has = [a.has("b-wr-open"), a.has("b-lock-1")];
    await end();
    pickSource({ kind: "local" });
    return has;
  };
  expect(await writes("here")).toEqual([true, true]);
  expect(await writes("in a browser")).toEqual([false, false]);
  expect(await writes("on a server")).toEqual([false, false]);
});

it("turns a lock in the store that is shown, and counts what was written", async () => {
  instead.memory_lock = null;
  const a = await app("answers");
  await a.open("msub-list", "b-lock-1");
  expect(invoke).toHaveBeenCalledWith("memory_lock", {
    store: DB,
    agent: "a",
    id: 1,
    locked: true,
  });
  const reads = () => asked.filter((r) => r === "overview").length;
  const before = reads();
  instead.memory_make = { is: "saved", id: 2, locked: false, shortened: false };
  await a.open("b-wr-open");
  await a.write("wr-text", "new");
  await a.open("b-wr-save");
  expect(invoke).toHaveBeenCalledWith("memory_make", {
    store: DB,
    agent: "a",
    text: "new",
    lock: false,
  });
  expect(reads()).toBe(before + 1);
  // One that was asked for before the memory was there does not count it.
  let come = (_: unknown) => {};
  const counted = await answer("answers", "api_get", { route: "overview" });
  instead.overview = new Promise((go) => {
    come = go;
  });
  window.dispatchEvent(new Event("focus"));
  await a.settle();
  await a.open("b-wr-open");
  await a.write("wr-text", "newer");
  await a.open("b-wr-save");
  const asking = reads();
  Reflect.deleteProperty(instead, "overview");
  come(counted);
  await a.settle();
  expect(reads()).toBe(asking + 1);
});

it("has a memory written only for an agent the store has memories of", async () => {
  const none = await app("holds nothing");
  await none.open("msub-list");
  expect(none.has("b-wr-open")).toBe(false);
  await end();
  const { overview } = routes(1) as { overview: { agents: object[] } };
  const nameless = { ...overview.agents[0], id: "" };
  instead.overview = { ...overview, agents: [nameless, ...overview.agents] };
  const a = await app("answers");
  await a.open("msub-list", "b-wr-open");
  expect(a.text("b-hi-wr-agent")).toBe(`${W.writing.agent} a`);
  await a.open("b-hi-wr-agent");
  expect(a.has("b-hi-wr-agent-")).toBe(false);
});

it("makes the memory screens anew when another store answers", async () => {
  const { overview, memories } = routes(1) as {
    overview: object;
    memories: { rows: object[] };
  };
  const a = await app("answers");
  await a.open("msub-list", "b-wr-open");
  await a.write("wr-text", "begun");
  // The service of the store ends, and that of another one is found in its place.
  const rows = [{ ...memories.rows[0], snippet: "of another store" }];
  instead.overview = { ...overview, db: "/b.db" };
  instead.memories = { ...memories, rows };
  window.dispatchEvent(new Event("focus"));
  await a.settle();
  expect(a.says()).toContain("of another store");
  // The field is closed over the other list, with what was begun in it.
  expect(a.has("wr-text")).toBe(false);
  expect(a.text("b-wr-open")).toBe("begun");
  instead.memory_lock = null;
  await a.open("b-lock-1");
  expect(invoke).toHaveBeenCalledWith(
    "memory_lock",
    expect.objectContaining({ store: "/b.db" }),
  );
  // The page of a memory goes with the store it is of.
  await a.press(a.part("or"));
  expect(a.has("b-mem-back")).toBe(true);
  instead.overview = { ...overview, db: "/c.db" };
  window.dispatchEvent(new Event("focus"));
  await a.settle();
  expect(a.has("b-mem-back")).toBe(false);
});

it("keeps the memory screens as they are once the first store is known", async () => {
  const { overview } = routes(1);
  instead.overview = Promise.reject(refusal);
  const a = await app("answers");
  await a.open("msub-health");
  const reads = () => asked.filter((r) => r === "state").length;
  const before = reads();
  instead.overview = overview;
  window.dispatchEvent(new Event("focus"));
  await a.settle();
  expect(reads()).toBe(before);
});
