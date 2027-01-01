import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiError, MemoryRow } from "../api";
import type { MemoryScreen, View } from "../screens";
import type { Ranker } from "./rank";
import { useSearch } from "./useSearch";

vi.mock("../platform", () => ({ inApp: false }));
// The tests read what the bar is given, and call what it calls.
vi.mock("./SearchBar", () => ({ SearchBar: () => null }));

type Search = ReturnType<typeof useSearch>;
interface Bar {
  open: boolean;
  count: string;
  onApply: (typed: string) => void;
  onEnter: (typed: string) => void;
  onPick: (index: number) => void;
}
/** What the window tells the search. */
interface Window {
  shown: boolean;
  service: object | null;
  view: View;
  screen: MemoryScreen;
}

const UNREACHABLE: ApiError = { kind: "unreachable", message: "no service" };
const REFUSED: ApiError = { kind: "http", status: 400, message: "no sort" };

// The search draws nothing of its own here, so the page React needs is only what it
// touches of one: something to hang the root on, and to listen at.
const page = new EventTarget();
let end = async () => {};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("document", page);
  vi.stubGlobal("HTMLIFrameElement", class {});
});
afterEach(async () => {
  await end();
  vi.unstubAllGlobals();
});

/** The window as far as the search goes. `see` is given what the search returns. */
function Screens(props: {
  at: Window;
  ranker: Ranker;
  show: (screen: MemoryScreen) => void;
  uncover: () => void;
  see: (search: Search) => void;
}) {
  const { shown, service, view, screen } = props.at;
  props.see(
    useSearch(
      shown ? props.ranker : null,
      service,
      view,
      screen,
      props.show,
      props.uncover,
    ),
  );
  return null;
}

/** The window with a search in it. `says` is what the running service answers when it
 * is asked whether it ranks searches, and to a search. */
async function opened(
  ranks: boolean | null,
  at: Partial<Window> = {},
  answer: { rows: MemoryRow[] } | ApiError = { rows: [] },
) {
  const says: {
    ranks: boolean | null | Promise<boolean | null>;
    answer: typeof answer;
  } = { ranks, answer };
  const log: string[] = [];
  const reply = async (search: string) => {
    log.push(search);
    if ("kind" in says.answer) throw says.answer;
    return says.answer;
  };
  const ranker: Ranker = {
    ranks: async () => {
      log.push("ranks?");
      return says.ranks;
    },
    memories: (q) => reply(`memories:${q}`),
    episodes: (q) => reply(`episodes:${q}`) as never,
  };
  let now: Window = {
    shown: true,
    service: {},
    view: "mem",
    screen: "overview",
    ...at,
  };
  let search = null as unknown as Search;
  const container = Object.assign(new EventTarget(), {
    nodeType: 1,
    tagName: "DIV",
    ownerDocument: page,
    textContent: "",
  });
  const root = createRoot(container as unknown as Element);
  const see = (s: Search) => {
    search = s;
  };
  const show = (screen: MemoryScreen) => {
    now = { ...now, view: "mem", screen };
    draw();
  };
  let uncovered = 0;
  const uncover = () => {
    uncovered++;
  };
  const draw = () =>
    root.render(
      createElement(Screens, { at: now, ranker, show, uncover, see }),
    );
  const move = async (to: Partial<Window>) => {
    now = { ...now, ...to };
    await act(async () => draw());
  };
  end = () => act(async () => root.unmount());
  await move({});
  return {
    says,
    move,
    /** What was asked since the last look. */
    asked: () => log.splice(0),
    search: () => search,
    /** Whether what the bar did since the last look was to be seen on the screen. */
    uncovered: () => {
      const did = uncovered > 0;
      uncovered = 0;
      return did;
    },
    at: () => now,
    bar: () => (search.bar?.props ?? null) as Bar | null,
    openBar: () => act(async () => search.open?.()),
    cmdK: () =>
      act(async () => {
        page.dispatchEvent(
          Object.assign(new Event("keydown"), { metaKey: true, key: "k" }),
        );
      }),
    type: (q: string) => act(async () => search.bar?.props.onApply(q)),
    enter: (q: string) => act(async () => search.bar?.props.onEnter(q)),
    /** The window closes, and opens again on what `service` is then. */
    reopen: async (service: object | null) => {
      await move({ shown: false, service: null });
      await move({ shown: true, service: null });
      await move({ service });
    },
  };
}

describe("useSearch", () => {
  it("offers a search only once the running service is known to rank them", async () => {
    const yes = await opened(true);
    expect(yes.search().open).toBeDefined();
    await end();
    const no = await opened(false);
    expect(no.search()).toMatchObject({ open: undefined, refused: true });
    await no.cmdK();
    expect(no.bar()).toBeNull();
    await end();
    const untold = await opened(null);
    expect(untold.search()).toMatchObject({ open: undefined, refused: false });
  });

  it("sends a query typed once, to the screen that is open", async () => {
    const s = await opened(true, { screen: "episodes" });
    await s.openBar();
    s.asked();
    await s.type("login");
    expect(s.asked()).toEqual(["episodes:login"]);
    await s.type("login ");
    expect(s.asked()).toEqual([]);
    expect(s.bar()?.count).toBe("エピソードに0件");
    expect(s.search().episodes?.query).toBe("login");
    await s.type("");
    expect(s.asked()).toEqual([]);
  });

  it("asks only where the results are shown, and asks a failed one again", async () => {
    const s = await opened(true, {}, UNREACHABLE);
    await s.openBar();
    s.asked();
    await s.type("login");
    expect(s.at().screen).toBe("list");
    expect(s.asked()).toEqual(["memories:login"]);
    expect(s.bar()?.count).toBe("検索エラー");
    // Closed, and on a screen that shows no results, it is not needed.
    await s.cmdK();
    await s.move({ screen: "overview" });
    expect(s.asked()).toEqual([]);
    await s.openBar();
    expect(s.asked()).toEqual(["memories:login"]);
    expect(s.at().screen).toBe("overview");
    // Enter opens the list and tries again.
    s.says.answer = { rows: [] };
    await s.enter("login");
    expect(s.at().screen).toBe("list");
    expect(s.asked()).toEqual(["memories:login"]);
    expect(s.bar()?.count).toBe("記憶の一覧に0件");
  });

  it("offers no search while the window has no service to ask", async () => {
    const s = await opened(true, { screen: "list" });
    await s.openBar();
    await s.type("login");
    await s.reopen(null);
    s.asked();
    expect(s.search().open).toBeUndefined();
    await s.cmdK();
    expect(s.bar()).toBeNull();
    expect(s.asked()).toEqual([]);
    // A service answers again. Until it has said that it ranks searches it is sent
    // none, and the list says that the query, still applied, is on its way.
    let say = (_: boolean) => {};
    s.says.ranks = new Promise((resolve) => {
      say = resolve;
    });
    await s.move({ service: {} });
    expect(s.asked()).toEqual(["ranks?"]);
    expect(s.search().open).toBeUndefined();
    expect(s.search().list).toMatchObject({ query: "login", ranked: null });
    await act(async () => say(true));
    expect(s.asked()).toEqual(["memories:login"]);
    expect(s.search().open).toBeDefined();
    expect(s.search().list?.ranked).toMatchObject({ query: "login", rows: [] });
  });

  it("keeps the bar while the overview is read again, and asks the service that has it then", async () => {
    const s = await opened(true, { screen: "list" });
    await s.openBar();
    await s.type("login");
    s.asked();
    let say = (_: boolean) => {};
    s.says.ranks = new Promise((resolve) => {
      say = resolve;
    });
    await s.move({ service: {} });
    expect(s.bar()).toMatchObject({ open: true, query: "login" });
    expect(s.asked()).toContain("ranks?");
    await act(async () => say(false));
    expect(s.search()).toMatchObject({ open: undefined, refused: true });
  });

  it("asks the service found on reopening whether it ranks searches", async () => {
    const s = await opened(true, { screen: "list" });
    await s.openBar();
    await s.type("login");
    s.asked();
    s.says.ranks = false;
    s.says.answer = REFUSED;
    await s.reopen({});
    // It is asked no search, and the list is the plain one.
    expect(s.asked()).toEqual(["ranks?"]);
    expect(s.search()).toMatchObject({
      open: undefined,
      refused: true,
      list: null,
    });
  });

  it("clears the query when the service turns out not to rank it", async () => {
    const s = await opened(true, { screen: "list" }, REFUSED);
    await s.openBar();
    s.says.ranks = false;
    await s.type("login");
    expect(s.search()).toMatchObject({ refused: true, list: null });
    expect(s.bar()).toBeNull();
    // One that ranks takes its place: the bar does not open by itself.
    s.says.ranks = true;
    await s.move({ screen: "overview" });
    expect(s.search().open).toBeDefined();
    expect(s.bar()?.open).toBe(false);
  });

  it("asks a service without the sort again only as a memory screen opens", async () => {
    const s = await opened(false);
    expect(s.asked()).toEqual(["ranks?"]);
    // The other views leave an idle service idle.
    for (const view of ["conn", "proc", "set"] as const) await s.move({ view });
    expect(s.asked()).toEqual([]);
    await s.move({ view: "mem" });
    expect(s.asked()).toEqual(["ranks?"]);
    s.says.ranks = true;
    await s.move({ screen: "list" });
    expect(s.asked()).toEqual(["ranks?"]);
    expect(s.search().open).toBeDefined();
    await s.move({ screen: "episodes" });
    expect(s.asked()).toEqual([]);
  });

  it("uncovers the screen for what it changes there, and not for being open", async () => {
    const s = await opened(true, { screen: "network" });
    await s.openBar();
    expect(s.search().opened).toBe(true);
    // No query before or now.
    await s.type(" ");
    await s.enter("");
    expect(s.uncovered()).toBe(false);
    await s.type("login");
    expect(s.uncovered()).toBe(true);
    expect(s.search().graph?.query).toBe("login");
    await s.cmdK();
    expect(s.search().opened).toBe(false);
    await s.openBar();
    expect(s.uncovered()).toBe(false);
    // The results applied already are shown again, and one is picked.
    await s.enter("login");
    expect(s.uncovered()).toBe(true);
    // A pick is made of results, which there are only of memories the graph draws.
    await act(async () => s.search().graph?.drawn(new Set([1])));
    await act(async () => s.bar()?.onPick(0));
    expect(s.uncovered()).toBe(true);
    await s.type("");
    expect(s.uncovered()).toBe(true);
    expect(s.search().graph?.query).toBe("");
  });

  it("asks a service read on another view, where the shortcut works too", async () => {
    const s = await opened(true, { view: "conn", service: null });
    expect(s.asked()).toEqual([]);
    await s.move({ service: {} });
    expect(s.asked()).toEqual(["ranks?"]);
    await s.cmdK();
    expect(s.bar()?.open).toBe(true);
  });
});
