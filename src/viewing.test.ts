// The app's screens while the memories of a server on another computer are looked at.
import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ApiError } from "./api";
import { APPS } from "./connections/apps";
import { forgetLayouts } from "./graph/layout";
import { AGAIN } from "./Nothing";
import type { Remote } from "./remotes/api";
import { option, VIEWING, whyNot } from "./remotes/viewingWords";
import { MEMORY_SCREENS, SETTINGS_SECTIONS } from "./screens";
import { blankPage, Part } from "./testPage";
import { W } from "./words";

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
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
// What draws on a canvas, which there is none of here.
vi.mock("./background/flutedGallery", () => ({
  mountFlutedGallery: () => ({ setDark() {}, destroy() {} }),
}));
vi.mock("./agentMark", () => ({ AgentMark: () => null, useDark: () => false }));
/** Where the graphs drawn keep their layouts. */
const layouts = vi.hoisted((): string[] => []);
vi.mock("./graph/graphView", () => ({
  mountGraph: (
    pane: Part,
    network: { nodes: { mem?: number }[] },
    { layoutKey }: { layoutKey: string },
  ) => {
    pane.own = `graph of ${network.nodes.map((n) => n.mem)}`;
    layouts.push(layoutKey);
    const nothing = () => {};
    const does = { tell: nothing, search: nothing, pick: nothing };
    return { ...does, centre: nothing, destroy: nothing };
  },
}));

const LOCAL = "local";
const HOME = "r_00000001";
const WORK = "r_00000002";
/** Everything in a store has its name in it, and all three are at the same path. */
const NAMES: Record<string, string> = {
  [LOCAL]: "HERE",
  [HOME]: "HOME",
  [WORK]: "WORK",
};
const DB = "/h/s.db";
const AT = "2026-12-24T01:00:00Z";

const server = (id: string, more: Partial<Remote> = {}): Remote => {
  const host = `${NAMES[id].toLowerCase()}.example`;
  return {
    id,
    label: `server ${id}`,
    base_url: `https://${host}`,
    mcp_url: `https://${host}/mcp`,
    host,
    host_in_script: null,
    auth: "token",
    issuer: null,
    client_id: null,
    api: "v1",
    server_version: "2.7.0",
    signed_in: "yes",
    kept: "keychain",
    apps: [],
    added_at: 1,
    checked_at: 1,
    ...more,
  };
};

/** What the store `of` answers. */
function routes(of: string): Record<string, unknown> {
  const name = NAMES[of];
  const id = 1 + Object.keys(NAMES).indexOf(of);
  const count = 100 * id;
  const memory = {
    id,
    agent_id: `agent-${name}`,
    project_id: "",
    channel: "",
    timestamp: AT,
    snippet: `memory ${name}`,
    recall_count: 0,
    locked: false,
  };
  const times = { start_time: null, end_time: AT, created_at: AT };
  const entity = {
    id,
    name: `entity ${name}`,
    aliases: [],
    agent_id: memory.agent_id,
    created_at: AT,
  };
  const page = { total: count, rows: [memory] };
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
      agents: [{ id: memory.agent_id, count, last: AT }],
      recent: [memory],
      recalled: [],
    },
    memories: page,
    memory: { ...memory, content: `all of ${name}`, last_recalled_at: null },
    episodes: {
      total: count,
      rows: [{ ...memory, ...times, snippet: `episode ${name}` }],
    },
    entities: {
      total: count,
      rows: [{ ...entity, mentions: 0, relations: 0 }],
    },
    entity: {
      ...entity,
      ...{ mentions: [], mentions_total: 0, relations: [], relations_total: 0 },
    },
    graph: {
      view: "folder",
      total: count,
      shown: count,
      nodes: [{ id: `m:${id}`, kind: "memory", mem: id }],
      links: [],
      has_vector: true,
    },
    search: { total: 1, rows: [{ ...memory, snippet: `found ${name}` }] },
    state: {
      memories: { total: count, without_embedding: 3 },
      episodes: { total: count, without_embedding: 0 },
      schema: id,
      calibration: null,
      vectors: told("in_use", "idle", 3),
    },
    health: { issues: [{ type: `issue ${name}`, severity: "warn" }] },
    recalls: {
      rows: [
        {
          ...{ kind: "write", id, at: AT, tool: "store", via: "mcp" },
          ...{ agent_id: memory.agent_id, project_id: "", channel: "" },
          ...{ refs: [`mem:${id}`], n: 1, detail: { result: "stored" } },
          records: { [`mem:${id}`]: { text: `write ${name}`, missing: false } },
        },
      ],
      next: null,
      recording: {
        ...{ recalls: false, writes: true, decided_by: "default" },
        ...{ store_choice: null, recalls_kept: 200 },
      },
      dropped: 0,
    },
    // Of what a server is asked for, this is not.
    ...(of === LOCAL && { instance: { store: DB } }),
    "tool-surface": {
      surface: "full",
      decided_by: "store_age",
      store_choice: null,
    },
  };
}

const told = (state: string, fill: string, remaining: number) => ({
  mode: "http",
  state,
  model: "bge-m3-int8",
  remote: true,
  repair_busy: false,
  backfill: {
    state: fill,
    done: 100 - remaining,
    total: 100,
    remaining,
    failed: 0,
  },
});

const COMMANDS: Record<string, unknown> = {
  service_renew: false,
  services: {
    home: "/h",
    stores: [
      { path: DB, chosen: true, running: true, version: "2.7.0", act: null },
    ],
    embedding: null,
    verbs: { hold: true, start: true },
  },
  vectors: { said: { kind: "silent" }, known: false, model: null, press: null },
  connections_status: APPS.map(({ id }) => ({ id, present: false })),
  provision_state: {
    state: { state: "ready", version: "2.7.0" },
    running: null,
    cpersona: "2.7.0",
    python: "3.13",
  },
  setup_store: { path: DB, home: "/h" },
  general: { login: true, icon: true },
  embedding_status: {
    ...{ state: "ready", model: "m", dir: "/h/m", received: 1, offer: null },
    ...{ verified_at: null, running: null, failure: null },
  },
  terminal_command: { finds: "ours", at: null, added: false, set_up: true },
};

/** What was asked for: a command, or a route with the store it was asked of. */
const asked: string[] = [];
/** The registered servers, or that they cannot be read. */
let servers: Remote[] | "unreadable" = [];
/** Those only a later version of the app can read. */
let unread: string[] = [];
/** What answers otherwise, by what is asked: a failure is thrown, a promise waited for. */
let instead: Record<string, unknown> = {};
const kept = new Map<string, string>();
const fails = (error: ApiError) => ({ fails: error });

async function answer(command: string, said?: unknown) {
  const { route, target } = (said ?? {}) as {
    route: string;
    target?: { kind: string; id: string };
  };
  const of = target?.kind === "remote" ? target.id : LOCAL;
  const what = command === "api_get" ? `${of} ${route}` : command;
  asked.push(what);
  const other = instead[what] ?? instead[`${of} *`];
  if (other !== undefined) {
    const got = await (typeof other === "function" ? other() : other);
    if (got && typeof got === "object" && "fails" in got) throw got.fails;
    return got;
  }
  if (command === "remotes") {
    if (servers === "unreadable")
      throw { kind: "list_unusable", message: "no" };
    return { servers, unread };
  }
  const known = command === "api_get" ? routes(of)[route] : COMMANDS[command];
  if (known === undefined) throw { kind: "http", status: 500, message: "no" };
  return known;
}

const every = (part: Part, is: (p: Part) => boolean): Part[] => [
  ...(is(part) ? [part] : []),
  ...part.children.flatMap((c) => every(c, is)),
];

let end = async () => {};
beforeEach(() => {
  asked.length = 0;
  layouts.length = 0;
  instead = {};
  servers = [server(HOME), server(WORK)];
  unread = [];
  kept.clear();
  page.shown = true;
  platform.inApp = true;
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  });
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
  });
});
afterEach(async () => {
  await end();
  for (const name of ["querySelector", "querySelectorAll", "select"])
    Reflect.deleteProperty(Part.prototype, name);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** The app, with the store `of` chosen when it was last used. */
async function app(of: string = LOCAL) {
  if (of !== LOCAL)
    kept.set("cpp-source", JSON.stringify({ kind: "remote", id: of }));
  vi.mocked(invoke).mockImplementation(answer as typeof invoke);
  vi.stubGlobal("fetch", async (url: string) => {
    const [, route] = /v1\/([a-z-]+)/.exec(url) ?? [];
    return { ok: true, json: () => answer("api_get", { route }) };
  });
  const { default: App } = await import("./App");
  const place = new Part("DIV", document);
  const root = createRoot(place as never);
  const draw = () => act(async () => root.render(createElement(App)));
  const settle = (ms = 1000) =>
    act(async () => vi.advanceTimersByTimeAsync(ms));
  await draw();
  await settle();
  end = async () => {
    await act(async () => root.unmount());
    end = async () => {};
  };
  const find = (id: string) => place.find((p) => p.id === id);
  const send = async (target: Part, type: string) => {
    const hears = type === "click" ? place.listeners : place.hears[type];
    await act(async () => {
      for (const hear of hears) hear({ type, target });
    });
  };
  const click = async (...ids: string[]) => {
    for (const id of ids) {
      const target = find(id);
      if (!target) throw new Error(`no ${id}`);
      target.focus();
      await send(target, "click");
      await settle();
    }
  };
  const main = () => place.find((p) => p.nodeName === "MAIN");
  return {
    draw,
    settle,
    click,
    /** Chooses the store `of` in the list, without waiting for what follows. */
    pick: async (of: string) => {
      const list = find("src");
      if (!list) throw new Error("no list");
      await send(
        Object.assign(list, { value: of === LOCAL ? "" : of }),
        "change",
      );
    },
    press: async (is: (p: Part) => boolean) => {
      const target = place.find(is);
      if (!target) throw new Error("not there");
      await send(target, "click");
      await settle();
    },
    type: (id: string, value: string) =>
      Object.assign(find(id) ?? {}, { value }),
    has: (id: string) => !!find(id),
    text: (id: string) => find(id)?.textContent,
    all: () => place.textContent,
    side: () => place.find((p) => p.attributes.class === "sd"),
    main,
    heading: () => place.find((p) => p.nodeName === "H1")?.textContent,
    /** The buttons of the main pane, by their ids. */
    offers: () => {
      const pane = main();
      const found = pane ? every(pane, (p) => p.nodeName === "BUTTON") : [];
      return found.map((p) => p.id);
    },
    row: (name: string) =>
      place.find(
        (p) => p.attributes.class === "row" && p.textContent.startsWith(name),
      ),
    button: every,
    place,
  };
}
type App = Awaited<ReturnType<typeof app>>;

const SCREENS = MEMORY_SCREENS.flatMap((e) =>
  "id" in e ? [`msub-${e.id}`] : [],
);
const row = (p: Part) => p.attributes.class === "or";
const reads = () => asked.filter((what) => what.includes(" "));
/** The names of the stores that something on the screen is of. */
const shown = (a: App) =>
  Object.values(NAMES).filter((name) => a.all().includes(name));

/** An answer that comes when it is told to. */
function held() {
  let go = (_: unknown) => {};
  const waits = new Promise((come) => {
    go = come;
  });
  return { waits, go };
}

it("has nothing of servers for who registered none, nor in a browser", async () => {
  const none = async () => {
    const a = await app();
    for (const id of SCREENS) {
      await a.click(id);
      expect([a.has("src"), a.has("b-src-back")], id).toEqual([false, false]);
    }
    expect(a.side()?.children[0].id).toBe("msub-overview");
    await a.click("nv-proc");
    expect(a.has("b-proc-server")).toBe(false);
    await a.click("nv-set", "sec-network");
    const network = a.main()?.textContent.includes(VIEWING.networkMeans);
    await end();
    return network;
  };
  servers = [];
  expect(await none()).toBe(true);
  // Nor where the list cannot be read.
  vi.resetModules();
  servers = "unreadable";
  await none();
  // What another page of the same place kept is not taken for a server's.
  vi.resetModules();
  platform.inApp = false;
  servers = [server(HOME)];
  kept.set("cpp-source", JSON.stringify({ kind: "remote", id: HOME }));
  expect(await none()).toBe(false);
});

it("names whose memories are shown, and leads to where the servers are kept", async () => {
  servers = [server(HOME), server(WORK, { signed_in: "expired" })];
  const a = await app();
  const options = () =>
    every(a.place, (p) => p.nodeName === "OPTION").map((o) => o.textContent);
  const names = [VIEWING.thisComputer, ...servers.map(option)];
  expect(options()).toEqual(names);
  expect(names[1]).not.toContain(names[2].slice(names[2].indexOf("(")));
  expect(a.side()?.textContent).toContain("~/s.db");
  expect(a.has("b-src-back")).toBe(false);
  await a.pick(HOME);
  await a.settle();
  expect(a.side()?.textContent).toContain("home.example");
  expect(a.side()?.textContent).not.toContain("~/s.db");
  for (const id of SCREENS) {
    await a.click(id);
    expect(a.all(), id).toContain(VIEWING.band);
  }
  await a.click("b-src-manage");
  expect(a.side()?.textContent).toContain("接続済み");
  expect(a.heading()).toBe(`server ${HOME}`);
  // The other screens are of this computer.
  expect(a.all()).not.toContain(VIEWING.band);
  await a.click("nv-mem", "b-src-back");
  expect([a.has("b-src-back"), shown(a)]).toEqual([false, ["HERE"]]);
});

it("reads the memory screens and the search of the server, and all else of this computer", async () => {
  const a = await app(HOME);
  for (const id of SCREENS) await a.click(id);
  await a.click("msub-list");
  await a.press(row);
  await a.click("nv-search");
  a.type("fsq", "login");
  await a.click("fsgo");
  await a.click("msub-history", "hi-write-2");
  expect(shown(a)).toEqual(["HOME"]);
  const routesRead = [
    ...["entities", "entity", "episodes", "graph", "health", "memories"],
    ...["memory", "overview", "recalls", "search", "state"],
  ];
  expect([...new Set(reads())].sort()).toEqual(
    routesRead.map((route) => `${HOME} ${route}`),
  );
  // An older service here makes way before a read of this computer's memories alone.
  expect(asked).not.toContain("service_renew");
  asked.length = 0;
  for (const e of SETTINGS_SECTIONS)
    if ("id" in e) await a.click("nv-set", `sec-${e.id}`);
  expect(reads().length).toBeGreaterThan(2);
  expect(reads().filter((what) => !what.startsWith(LOCAL))).toEqual([]);
});

it("keeps no answer to one source for the next, on any screen", async () => {
  const a = await app();
  for (const [screen, ...waited] of [
    ["overview", "overview"],
    ["list", "memories"],
    ["episodes", "episodes"],
    ["profiles"],
    ["entities", "entities", "entity"],
    ["network", "graph", "memories"],
    ["health", "health", "state"],
    ["history", "recalls"],
  ]) {
    for (const [from, to] of [
      [LOCAL, HOME],
      [HOME, WORK],
      [WORK, LOCAL],
    ]) {
      // As the source is left, its answers are still to come.
      const late = waited.map((route) => ({ route, ...held() }));
      instead = Object.fromEntries(
        late.map(({ route, waits }) => [`${from} ${route}`, waits]),
      );
      if (screen === "overview") {
        window.dispatchEvent(new Event("focus"));
        await a.settle();
      } else await a.click("msub-overview");
      await a.click(`msub-${screen}`);
      await a.pick(to);
      expect(shown(a), `${screen}: ${from}, left`).not.toContain(NAMES[from]);
      for (const { route, go } of late) go(routes(from)[route]);
      await a.settle();
      expect(shown(a), `${screen}: ${from} to ${to}`).toEqual(
        // The state has but its numbers, and the graph is drawn elsewhere.
        [NAMES[to]].filter(() => screen !== "network"),
      );
      const id = 1 + Object.keys(NAMES).indexOf(to);
      expect(a.text("msub-list")).toContain(`${100 * id}`);
      if (screen === "network")
        expect(a.main()?.textContent).toBe(`graph of ${id}`);
      if (screen === "health")
        expect(a.main()?.textContent).toContain(`バージョン${id}`);
    }
  }
});

it("asks no other store for the rest of what it began to read of one", async () => {
  const a = await app(HOME);
  const similar = held();
  instead = { [`${HOME} graph`]: similar.waits };
  await a.click("msub-list");
  await a.press(row);
  await a.pick(LOCAL);
  await a.settle();
  asked.length = 0;
  similar.go({
    links: [{ s: "m:2", t: "m:7", kind: "similar", w: 1 }],
    has_vector: true,
  });
  await a.settle();
  expect(reads().filter((what) => what.startsWith(LOCAL))).toEqual([]);
});

it("leaves the page, the search and the choices made with their source", async () => {
  const a = await app();
  await a.click("nv-search");
  a.type("fsq", "login");
  await a.click("fsgo");
  expect(a.all()).toContain("found HERE");
  await a.press(row);
  expect(a.all()).toContain("all of HERE");
  const bar = () => {
    const at = a.place.find((p) => p.id === "fs");
    return !!at && !("hidden" in at.attributes);
  };
  await a.click("nv-search");
  expect(bar()).toBe(true);
  await a.pick(HOME);
  await a.settle();
  // The list of all, without the page over it, and the bar closed and empty.
  expect(bar()).toBe(false);
  expect(a.has("b-mem-back")).toBe(false);
  expect(a.all()).toContain("memory HOME");
  expect(a.all()).not.toContain("found");
  asked.length = 0;
  await a.click("nv-search");
  expect(
    (a.place.find((p) => p.id === "fsq") as unknown as { value: string }).value,
  ).toBe("");
  expect(asked).not.toContain(`${HOME} search`);

  await a.click("msub-entities");
  await a.pick(WORK);
  await a.settle();
  expect(a.main()?.textContent).toContain("entity WORK");
  expect(asked.filter((what) => what === `${WORK} entity`)).toHaveLength(1);

  await a.click("msub-history", "b-hi-agent", "b-hi-agent-agent-WORK");
  expect(a.has("b-hi-clear")).toBe(true);
  await a.pick(HOME);
  await a.settle();
  expect(a.has("b-hi-clear")).toBe(false);
});

it("asks each store anew whether it can be searched", async () => {
  instead[`${WORK} search`] = fails({ kind: "http", status: 400, message: "" });
  const a = await app();
  const can = () =>
    !(
      "disabled" in
      (a.place.find((p) => p.id === "nv-search")?.attributes ?? {})
    );
  expect(can()).toBe(true);
  await a.pick(WORK);
  expect(can()).toBe(false);
  await a.settle();
  expect(can()).toBe(false);
  await a.pick(HOME);
  await a.settle();
  expect(can()).toBe(true);
});

it("keeps each store's graph as it was laid out, also those at the same path", async () => {
  const a = await app();
  await a.click("msub-network");
  for (const of of [HOME, WORK, LOCAL]) {
    await a.pick(of);
    await a.settle();
  }
  const [here, home, work, again] = layouts;
  // As it was kept before there were servers.
  expect([here, again]).toEqual([`cpp.layout:${DB}`, `cpp.layout:${DB}`]);
  expect(new Set([here, home, work]).size).toBe(3);
  // What a server's removal forgets goes by the key that the app gave its graph.
  const stored = Object.fromEntries(layouts.map((key) => [key, "{}"]));
  Object.defineProperty(stored, "removeItem", {
    value: (key: string) => delete stored[key],
  });
  vi.stubGlobal("localStorage", stored);
  forgetLayouts(HOME);
  expect(Object.keys(stored)).toEqual([here, work]);
});

it("does not go back to this computer's memories for a service that made way late", async () => {
  const renewed = held();
  instead.service_renew = renewed.waits;
  const a = await app();
  await a.settle(10_000);
  expect(shown(a)).toEqual(["HERE"]);
  await a.pick(HOME);
  await a.settle();
  asked.length = 0;
  renewed.go(true);
  await a.settle();
  expect([shown(a), asked]).toEqual([["HOME"], []]);
});

const ERRORS: [ApiError, string[]][] = [
  [{ kind: "auth_expired", message: "m" }, ["b-na-remote", "b-retry"]],
  [
    { kind: "legacy_server", version: null, message: "m" },
    ["b-na-check", "b-na-remote"],
  ],
  [
    { kind: "not_open", version: "2.7.0", message: "m" },
    ["b-na-check", "b-na-remote"],
  ],
  [{ kind: "per_subject", message: "m" }, ["b-retry", "b-na-remote"]],
  [{ kind: "unreachable", message: "m" }, ["b-retry"]],
  [{ kind: "untrusted", message: "m" }, ["b-retry"]],
  [{ kind: "unknown_remote", message: "m" }, ["b-na-back", "b-retry"]],
  [{ kind: "unread_remote", message: "m" }, ["b-na-back", "b-retry"]],
  [{ kind: "keychain_unavailable", message: "m" }, ["b-retry"]],
  [{ kind: "http", status: 500, message: "why" }, ["b-retry"]],
  [{ kind: "http", status: 403, message: "why" }, ["b-retry", "b-na-remote"]],
];

it.each(ERRORS)(
  "says what is wrong with the server, and nothing of the services here: $kind",
  async (error, offers) => {
    instead[`${HOME} *`] = fails({ ...error, message: "english" } as ApiError);
    const a = await app(HOME);
    for (const id of SCREENS) {
      await a.click(id);
      const { title, text } = whyNot(error);
      expect([a.heading(), a.offers()], id).toEqual([title, offers]);
      expect(a.main()?.textContent).toContain(text);
      expect(a.main()?.textContent.includes("english")).toBe(
        error.kind === "http",
      );
      expect(a.has("b-src-back")).toBe(true);
    }
    const own = ["services", "service_renew", "service_act", "setup_service"];
    expect(asked.filter((what) => own.includes(what))).toEqual([]);

    if (offers.includes("b-na-remote")) {
      await a.click("b-na-remote");
      expect(a.heading()).toBe(`server ${HOME}`);
      await a.click("nv-mem");
    }
    // Once it is put right, the same screen has the memories.
    instead = {};
    await a.click("msub-overview");
    if (offers.includes("b-retry") && a.has("b-retry"))
      await a.click("b-retry");
    if (a.has("b-na-check")) {
      instead.remote_check = server(HOME);
      await a.click("b-na-check");
      expect(asked).toContain("remote_check");
    }
    expect([a.heading(), shown(a)]).toEqual(["概要", ["HOME"]]);
  },
);

it("has other words for each of them", () => {
  const said = ERRORS.map(([error]) => whyNot(error));
  expect(new Set(said.map(({ line }) => line)).size).toBe(ERRORS.length);
  expect(new Set(said.map(({ text }) => text)).size).toBe(ERRORS.length);
});

it("does not call a server old that only has its reading turned off", () => {
  const off = whyNot({ kind: "not_open", version: "2.7.0", message: "" });
  expect(off.text).toContain("2.7.0");
  expect(off.text).toContain("CPERSONA_DASHBOARD_REMOTE");
  expect(off.text + off.line).not.toContain("古");
  // Whether or not an older one says its version.
  for (const version of [null, "2.6.19"]) {
    const old = whyNot({ kind: "legacy_server", version, message: "" });
    expect(old.text).toContain("古");
    expect(old.text).not.toContain("CPERSONA_DASHBOARD_REMOTE");
  }
});

it("looks at an older server again before it is read from again", async () => {
  const old = { kind: "legacy_server", version: null, message: "" } as const;
  instead[`${HOME} *`] = fails(old);
  const checked = held();
  instead.remote_check = checked.waits;
  const a = await app(HOME);
  asked.length = 0;
  await a.click("b-na-check", "b-na-check");
  // It is asked once, and says so meanwhile.
  expect(asked).toEqual(["remote_check"]);
  expect(a.main()?.textContent).toContain(VIEWING.rechecking);
  checked.go({ fails: { kind: "offline", message: "" } });
  await a.settle();
  expect(a.main()?.textContent).toContain(VIEWING.recheckFailed);
  expect(a.offers()).toEqual(["b-na-check", "b-na-remote"]);
  // One that ends after the user went on reads nothing.
  const late = held();
  instead.remote_check = late.waits;
  await a.click("b-na-check", "b-src-back");
  asked.length = 0;
  late.go(server(HOME));
  await a.settle();
  expect([asked, shown(a)]).toEqual([[], ["HERE"]]);
});

it("shows the server in the list as it is after what was wrong with it", async () => {
  const list = [server(HOME, { api: "legacy" })];
  servers = list;
  const old = { kind: "legacy_server", version: null, message: "" } as const;
  instead[`${HOME} *`] = fails(old);
  const a = await app(HOME);
  const now = () => a.side()?.textContent;
  expect(now()).toContain(option(list[0]));
  instead.remote_check = async () => {
    instead = {};
    servers = [server(HOME)];
    return server(HOME);
  };
  await a.click("b-na-check");
  expect(shown(a)).toEqual(["HOME"]);
  expect(now()).toContain(option(server(HOME)));
});

it("does not leave the memories on the screen after signing out of their server", async () => {
  const a = await app(HOME);
  instead[`${HOME} *`] = fails({ kind: "unreachable", message: "" });
  window.dispatchEvent(new Event("focus"));
  await a.settle();
  expect(shown(a)).toEqual(["HOME"]);
  instead[`${HOME} *`] = fails({ kind: "auth_expired", message: "" });
  window.dispatchEvent(new Event("focus"));
  await a.settle();
  expect(shown(a)).toEqual([]);
  expect(a.has("b-na-remote")).toBe(true);
});

it("says of the state's one half that failed that the server did not answer", async () => {
  instead[`${HOME} health`] = fails({ kind: "unreachable", message: "" });
  const a = await app(HOME);
  await a.click("msub-health");
  expect(a.heading()).toBe("記録先の状態");
  expect(a.main()?.textContent).toContain(VIEWING.noAnswer);
  expect(a.main()?.textContent).toContain(AGAIN);
});

it("leaves out the server's check where it is not for this sign-in", async () => {
  // A server gives it to who may read all of its store, and answers another with this.
  instead[`${HOME} health`] = fails({ kind: "http", status: 404, message: "" });
  const a = await app(HOME);
  await a.click("msub-health");
  expect(a.has("b-hl-check")).toBe(false);
  expect(a.main()?.textContent).not.toContain(W.health.checkFailed);
  expect(a.main()?.textContent).toContain("バージョン2");
});

it("offers nothing that changes a store but on this computer", async () => {
  const a = await app();
  const offered = async () => {
    await a.click("nv-mem", "msub-health");
    const repairs = a.has("b-hl-process");
    await a.click("msub-history");
    expect(a.main()?.textContent).toContain(W.history.recallsOff);
    return [repairs, a.has("b-hi-recording")];
  };
  expect(await offered()).toEqual([true, true]);
  await a.pick(HOME);
  await a.settle();
  expect(await offered()).toEqual([false, false]);
});

it("has a row for the server on the process screen while it is looked at", async () => {
  const a = await app(HOME);
  const box = () => {
    const button = a.place.find((p) => p.id === "b-proc-server");
    let part = button;
    while (part && part.attributes.class !== "box")
      part = part.parentNode as Part;
    return part?.children ?? [];
  };
  asked.length = 0;
  await a.click("nv-proc");
  const [service, vectors, ...more] = box();
  expect(more).toEqual([]);
  const tags = (p: Part) =>
    every(p, (q) => q.attributes.class === "ptag").map((q) => q.textContent);
  const buttons = (p: Part) =>
    every(p, (q) => q.nodeName === "BUTTON").map((q) => q.id);
  expect(service.textContent).toContain(`server ${HOME}`);
  expect(service.textContent).toContain(VIEWING.connected);
  expect([tags(service), buttons(service)]).toEqual([
    [VIEWING.tag],
    ["b-proc-server"],
  ]);
  expect(vectors.textContent).toContain("bge-m3 (int8)");
  expect(vectors.textContent).toContain("3件");
  expect([tags(vectors), buttons(vectors)]).toEqual([[], []]);

  // It is not asked again by a clock, nor as the window gets the focus.
  const times = () => asked.filter((what) => what === `${HOME} state`).length;
  expect(times()).toBe(1);
  for (let n = 0; n < 5; n++) {
    window.dispatchEvent(new Event("focus"));
    await a.settle(60_000);
  }
  expect([times(), reads()]).toEqual([1, [`${HOME} state`]]);
  await a.click("nv-mem", "nv-proc");
  expect(times()).toBe(2);

  instead[`${HOME} state`] = fails({ kind: "auth_expired", message: "" });
  await a.click("nv-mem", "nv-proc");
  const [failed, ...none] = box();
  expect(none).toEqual([]);
  expect(failed.textContent).toContain(
    whyNot({ kind: "auth_expired", message: "" }).line,
  );
  expect(failed.textContent).not.toContain(VIEWING.connected);
  await a.click("b-proc-server");
  expect(a.heading()).toBe(`server ${HOME}`);

  await a.click("nv-mem", "b-src-back", "nv-proc");
  expect(a.has("b-proc-server")).toBe(false);
});

it("goes back to this computer when the server is no longer registered", async () => {
  servers = [server(WORK)];
  const a = await app(HOME);
  expect(shown(a)).toEqual(["HERE"]);
  expect(JSON.parse(kept.get("cpp-source") ?? "")).toEqual({ kind: "local" });
});

it("stays with a server only a later version of the app can read, and says so", async () => {
  servers = [server(WORK)];
  unread = [HOME];
  const error: ApiError = { kind: "unread_remote", message: "" };
  instead[`${HOME} *`] = fails(error);
  const a = await app(HOME);
  expect(a.heading()).toBe(whyNot(error).title);
  expect(a.main()?.textContent).toContain("CPersona+をアップデート");
  expect(JSON.parse(kept.get("cpp-source") ?? "")).toEqual({
    kind: "remote",
    id: HOME,
  });
  await a.click("b-na-back");
  await a.settle();
  expect(shown(a)).toEqual(["HERE"]);
});

it("stays with the server while the list of them cannot be read", async () => {
  servers = "unreadable";
  const a = await app(HOME);
  expect(shown(a)).toEqual(["HOME"]);
  expect(a.has("src")).toBe(true);
  await a.pick(LOCAL);
  await a.settle();
  expect(shown(a)).toEqual(["HERE"]);
});

it("looks at the list again before it leaves a server that was only just registered", async () => {
  servers = [server(HOME)];
  const a = await app();
  servers = [server(HOME), server(WORK)];
  const { pickSource } = await import("./source");
  await act(async () => pickSource({ kind: "remote", id: WORK }));
  await a.settle();
  expect(shown(a)).toEqual(["WORK"]);
  // Removed since, which the read of its memories tells first.
  servers = [server(HOME)];
  instead[`${WORK} *`] = fails({ kind: "unknown_remote", message: "" });
  window.dispatchEvent(new Event("focus"));
  await a.settle();
  expect(shown(a)).toEqual(["HERE"]);
});
