// @ts-expect-error type error without @types/node package
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiGet, type Episode, type Memory } from "../api";
import { OpenRow } from "../memory/OpenRow";
import { blankPage, Part } from "../testPage";
import { W } from "../words";
import { copyText } from "./copy";
import { MemoryPages } from "./MemoryPages";
import { type MemoryPages as Pages, useMemoryPages } from "./useMemoryPages";

const WORDS = W.memory.page;

vi.mock("../platform", () => ({ inApp: true }));
vi.mock("../agentMark", () => ({ AgentMark: () => null }));
vi.mock("./copy", () => ({ copyText: vi.fn() }));
vi.mock("../api", async (real) => ({
  ...(await real<typeof import("../api")>()),
  apiGet: vi.fn(),
}));

const memory = (id: number, more: Partial<Memory> = {}): Memory => ({
  id,
  agent_id: "codex",
  project_id: "",
  channel: "",
  content: `text ${id}`,
  timestamp: "2026-12-25T03:00:00Z",
  recall_count: 0,
  last_recalled_at: null,
  locked: false,
  ...more,
});
const episode = (id: number, more: Partial<Episode> = {}): Episode => ({
  id,
  agent_id: "codex",
  project_id: "",
  channel: "",
  start_time: null,
  end_time: null,
  created_at: "2026-12-25 03:00:00",
  resolved: false,
  keywords: "",
  summary: `summary ${id}`,
  ...more,
});
const SAYS = WORDS.instead.memory;

let asked: string[] = [];
/** What the service answers of a memory, and of what is around it. */
let answers: (id: number, route: string) => unknown;
/** The memories joined to one, the farthest first. */
const around = (...ids: number[]) => ({
  has_vector: true,
  links: ids.map((t, i) => ({
    s: "m:1",
    t: `m:${t}`,
    kind: "similar",
    w: 0.6 + i / 10,
  })),
});
const refusal = (status: number) => ({ kind: "http", status, message: "" });

let end = async () => {};
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { page, window } = blankPage();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", page);
  asked = [];
  opens = "open";
  answers = (id, route) => (route === "graph" ? around(3, 2) : memory(id));
  vi.mocked(apiGet).mockImplementation((async (
    route: string,
    query: Record<string, string>,
  ) => {
    const id = Number(query.id ?? query.around);
    asked.push(`${route} ${id}`);
    const answer = await answers(id, route);
    if (answer && typeof answer === "object" && "kind" in answer) throw answer;
    return answer;
  }) as never);
});
afterEach(async () => {
  await end();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

interface Window {
  at: string;
  screen: "list" | "episodes" | "overview" | "network";
  searched: boolean;
  escapes: boolean;
  ready: boolean;
  /** The memories the screen lists. */
  rows: number[];
}
let pages: Pages;
/** What the rows of the screen open. */
let opens: "open" | "openEpisode";
const row = (id: number) => {
  const does = { text: `row ${id}`, onOpen: pages[opens] };
  return createElement(OpenRow, { key: id, of: memory(id), ...does });
};
const Screen = ({ rows }: { rows: number[] }) =>
  createElement("main", null, rows.map(row));
function Shown(props: Window & { onGraph: (id: number) => void }) {
  pages = useMemoryPages(props.at);
  return createElement(MemoryPages, {
    of: pages,
    ready: props.ready,
    screen: props.screen,
    searched: props.searched,
    escapes: props.escapes,
    onGraph: props.onGraph,
    // biome-ignore lint/correctness/noChildrenProp: the props need it
    children: createElement(Screen, { rows: props.rows }),
  });
}

async function opened(first: Partial<Window> = {}) {
  let now: Window = {
    at: "list",
    screen: "list",
    searched: false,
    escapes: false,
    ready: true,
    rows: [1, 7],
    ...first,
  };
  const place = new Part("DIV", document);
  const root = createRoot(place as never);
  const onGraph = vi.fn();
  const draw = (to: Partial<Window> = {}) => {
    now = { ...now, ...to };
    return act(async () =>
      root.render(createElement(Shown, { ...now, onGraph })),
    );
  };
  await draw();
  end = async () => {
    end = async () => {};
    await act(async () => root.unmount());
  };
  /** The screen and the pages over it, each in what covers it. */
  const layers = () => place.children[0].children;
  const top = () => layers()[layers().length - 1];
  const all = (is: (p: Part) => boolean, from: Part): Part[] => [
    ...(is(from) ? [from] : []),
    ...from.children.flatMap((c) => all(is, c)),
  ];
  /** The `detail` of a press by a key is 0. Says whether the browser goes on with it. */
  const hear = (
    type: string,
    target: Part | undefined,
    detail: number,
    timeStamp = 0,
  ) => {
    let stopped = false;
    let goesOn = true;
    const does = {
      stopPropagation: () => {
        stopped = true;
      },
      preventDefault: () => {
        goesOn = false;
      },
    };
    const hears = type === "click" ? place.listeners : place.hears[type];
    for (const hear of hears)
      if (!stopped) hear({ type, target, detail, timeStamp, ...does });
    return goesOn;
  };
  const click = (target: Part | undefined) =>
    act(async () => {
      if (!target) throw new Error("not there");
      // As a press in a browser does.
      target.focus();
      hear("click", target, 0);
    });
  const buttons = () => all((p) => p.nodeName === "BUTTON", top());
  return {
    draw,
    onGraph,
    layers,
    inert: () => layers().map((l) => "inert" in l.attributes),
    text: () => top().textContent,
    has: (id: string) => !!top().find((p) => p.id.startsWith(id)),
    /** What the page's bar has, from its start. */
    bar: () => buttons().map((b) => b.textContent),
    press: (id: string) => click(top().find((p) => p.id.startsWith(id))),
    /** Presses the nth row that opens a memory. */
    row: (n: number) =>
      click(all((p) => p.attributes.class === "or", top())[n]),
    rows: () =>
      all((p) => p.attributes.class === "or", top()).map((p) => p.textContent),
    /** Presses the button of the pointer where `target` is, for the `detail`th time in a
     * row. Says whether the browser goes on to select what is there. */
    point: async (target: Part | undefined, detail: number, at = 0) => {
      const selects = await act(async () =>
        hear("mousedown", target, detail, at),
      );
      await act(async () => hear("click", target, detail, at));
      return selects;
    },
    hears: (type: string) => place.hears[type],
    button: (id: string) => top().find((p) => p.id.startsWith(id)),
    nth: (n: number) => all((p) => p.attributes.class === "or", top())[n],
    one: (name: string) =>
      top().find((p) => p.attributes.class?.split(" ").includes(name)),
    alone: () =>
      all((p) => p.attributes.class === "vh", top()).map((p) => p.textContent),
    focused: () =>
      (document as unknown as { activeElement?: Part }).activeElement,
    /** Presses the Escape key; `taken`: something nearer to it has used it. */
    key: async (more: object = {}, taken = false) => {
      const e = Object.assign(new Event("keydown", { cancelable: true }), {
        key: "Escape",
        ...more,
      });
      if (taken) e.preventDefault();
      await act(async () => document.dispatchEvent(e));
      return e.defaultPrevented;
    },
    wait: (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms)),
  };
}

it("opens the memory of a row over the screen, which stays as it is and out of reach", async () => {
  const s = await opened();
  const under = s.layers()[0].children[0];
  expect(s.inert()).toEqual([false]);
  await s.row(1);
  expect(asked[0]).toBe("memory 7");
  expect(s.inert()).toEqual([true, false]);
  expect(s.one("mp-text")?.textContent).toBe("text 7");
  expect(s.focused()).toBe(s.one("mp-in"));
  asked = [];
  await s.press("b-mem-back");
  expect(s.inert()).toEqual([false]);
  // The same element, not one like it, and nothing was read for it.
  expect(s.layers()[0].children[0]).toBe(under);
  expect(asked).toEqual([]);
  expect(s.focused()?.textContent).toContain("row 7");
});

it("shows the whole text as it is written", async () => {
  const content = `<b>1</b>\n\n  ${"長".repeat(5000)}\nend`;
  answers = (id, route) =>
    route === "graph" ? around() : memory(id, { content });
  const s = await opened();
  await s.row(0);
  expect(s.one("mp-text")?.textContent).toBe(content);
  expect(s.one("mp-text")?.children).toEqual([]);
});

it("says whose it is and when it was stored above the text, and the other facts under it", async () => {
  answers = (id, route) =>
    route === "graph"
      ? around()
      : memory(id, {
          recall_count: 1234,
          last_recalled_at: "2026-12-26T00:30:00Z",
          locked: true,
          project_id: "p",
          channel: "c",
        });
  const s = await opened();
  await s.row(0);
  expect(s.one("mp-by")?.textContent).toBe(
    `codex${WORDS.stored} 2026-12-25 12:00`,
  );
  const card = s.one("cd")?.children.map((p) => p.attributes.class);
  expect(card).toEqual(["mp-by", "mp-text", "mp-facts"]);
  const facts = () => s.one("mp-facts")?.children.map((p) => p.textContent);
  expect(facts()).toEqual([
    `${WORDS.recalls}1,234`,
    `${WORDS.lastRecalled}2026-12-26 09:30`,
    WORDS.lock + WORDS.locked,
    `${WORDS.project}p`,
    `${WORDS.channel}c`,
    [WORDS.number, "mem:1"].join(""),
  ]);
  answers = (id, route) => (route === "graph" ? around() : memory(id));
  await s.press("b-mem-back");
  await s.row(0);
  // Without those it does not have.
  expect(facts()).toEqual([
    `${WORDS.recalls}0`,
    WORDS.lock + WORDS.unlocked,
    [WORDS.number, "mem:1"].join(""),
  ]);
});

it("goes to a similar memory and back by one, and leaves all of them at once", async () => {
  const s = await opened();
  await s.row(0);
  const page = s.one("mp-in");
  expect(s.rows().map((r) => r.slice(0, 6))).toEqual(["text 2", "text 3"]);
  expect(s.bar().slice(0, 2)).toEqual([WORDS.to.list, expect.any(String)]);
  await s.row(1);
  expect(s.one("mp-text")?.textContent).toBe("text 3");
  expect(s.bar().slice(0, 2)).toEqual([WORDS.previous, WORDS.to.list]);
  expect(s.inert()).toEqual([true, true, false]);
  asked = [];
  await s.press("b-mem-previous");
  // The page itself, which kept its scrolling, and the row that was pressed in it.
  expect(s.one("mp-in")).toBe(page);
  expect(s.inert()).toEqual([true, false]);
  expect(s.focused()?.textContent).toContain("text 3");
  expect(asked).toEqual([]);
  await s.row(0);
  await s.row(0);
  expect(s.layers()).toHaveLength(4);
  await s.press("b-mem-back");
  expect(s.inert()).toEqual([false]);
  expect(s.focused()?.textContent).toContain("row 1");
});

it("gives no id to two elements of the pages that are over one another", async () => {
  const s = await opened();
  await s.row(0);
  await s.row(0);
  const ids: string[] = [];
  const see = (p: Part) => {
    if (p.id) ids.push(p.id);
    p.children.forEach(see);
  };
  s.layers().forEach(see);
  expect(ids.length).toBeGreaterThan(5);
  expect(new Set(ids).size).toBe(ids.length);
});

it("leaves at the Escape key, but not where that is for something else", async () => {
  const s = await opened();
  expect(await s.key()).toBe(false);
  await s.row(0);
  await s.row(0);
  await s.key({ key: "a" });
  await s.key({ isComposing: true });
  await s.draw({ escapes: true });
  await s.key();
  expect(s.layers()).toHaveLength(3);
  await s.draw({ escapes: false });
  await s.key({}, true);
  expect(s.layers()).toHaveLength(3);
  expect(await s.key()).toBe(true);
  expect(s.inert()).toEqual([false]);
  expect(s.focused()?.textContent).toContain("row 1");
});

it("closes with its screen, and leaves the keyboard where that was changed", async () => {
  const s = await opened();
  await s.row(0);
  const field = new Part("INPUT", document);
  field.focus();
  await act(async () => pages.drop());
  expect(s.inert()).toEqual([false]);
  expect(s.focused()).toBe(field);
  await s.row(0);
  field.focus();
  await s.draw({ at: "overview", screen: "overview" });
  expect(s.inert()).toEqual([false]);
  // It does not come back with the screen.
  await s.draw({ at: "list", screen: "list" });
  expect(s.inert()).toEqual([false]);
  expect(s.focused()).toBe(field);
});

it("calls the screen it goes back to by its name", async () => {
  const s = await opened();
  await s.row(0);
  expect(s.bar()[0]).toBe(WORDS.to.list);
  await s.draw({ searched: true });
  expect(s.bar()[0]).toBe(WORDS.to.search);
  // A search stays applied while other screens are shown.
  await s.draw({ screen: "network" });
  expect(s.bar()[0]).toBe(WORDS.to.network);
  await s.draw({ screen: "overview" });
  expect(s.bar()[0]).toBe(WORDS.to.overview);
});

it("gives the keyboard to the screen where the row is gone", async () => {
  const s = await opened();
  await s.row(1);
  await s.draw({ rows: [1] });
  await s.press("b-mem-back");
  expect(s.focused()).toBe(s.layers()[0].children[0]);
});

it("gives the keyboard to what scrolls in a page whose row is gone", async () => {
  const s = await opened();
  await s.row(0);
  await s.row(0);
  // As with the window, which reads all of it anew as it opens.
  await s.draw({ ready: false });
  await s.draw({ ready: true });
  await s.press("b-mem-previous");
  expect(s.one("mp-text")?.textContent).toBe("text 1");
  expect(s.focused()).toBe(s.one("mp-in"));
});

it("has the keyboard again as the search bar closes", async () => {
  const s = await opened();
  const bar = document.createElement("DIV") as unknown as Part;
  const rest = document.createElement("DIV") as unknown as Part;
  for (const part of [bar, rest]) new Part("DIV", document).appendChild(part);
  bar.id = "fs";
  const field = new Part("INPUT", document);
  bar.appendChild(field);
  /** Opens the bar and closes it, with the keyboard on `last` by then. */
  const search = async (last: Part | null = field) => {
    await s.draw({ escapes: true });
    if (last) last.focus();
    else Object.assign(document, { activeElement: null });
    await s.draw({ escapes: false });
  };
  // Nothing is over the list, which leaves the keyboard alone.
  await search();
  expect(s.focused()).toBe(field);
  await s.row(0);
  const text = s.one("mp-in");
  await search();
  expect(s.focused()).toBe(text);
  // The bar can be gone by then, and the keyboard with it.
  await search(null);
  expect(s.focused()).toBe(text);
  const copy = s.button("b-mem-copy");
  copy?.focus();
  await search();
  expect(s.focused()).toBe(copy);
  // What opened the bar is not in the page.
  rest.focus();
  await search();
  expect(s.focused()).toBe(text);
  await search(rest);
  expect(s.focused()).toBe(rest);
});

it("takes the second press of a double click for nothing that the first has opened", async () => {
  const s = await opened();
  expect(await s.point(s.nth(0), 1)).toBe(true);
  expect(s.layers()).toHaveLength(2);
  // It selects no word there, either.
  expect(await s.point(s.nth(0), 2)).toBe(false);
  expect(await s.point(s.button("b-mem-graph"), 3)).toBe(false);
  expect([s.layers().length, s.onGraph.mock.calls]).toEqual([2, []]);
  // The next press is one again.
  expect(await s.point(s.nth(0), 1)).toBe(true);
  expect(s.layers()).toHaveLength(3);
  await s.point(s.button("b-mem-previous"), 1);
  await s.point(s.button("b-mem-back"), 2);
  expect(s.layers()).toHaveLength(2);
  await s.point(s.button("b-mem-back"), 1);
  await s.point(s.nth(1), 2);
  expect(s.layers()).toHaveLength(1);
  // A key's press has none of the pointer before it.
  await s.row(1);
  await s.press("b-mem-back");
  expect(s.layers()).toHaveLength(1);
});

it("keeps the second press from the graph, which hears it before it is known as one", async () => {
  const s = await opened({ at: "network", screen: "network" });
  /** Whether the press goes on to what is there. */
  const down = async (timeStamp: number) => {
    const press = { type: "pointerdown", target: s.nth(0), timeStamp };
    const stopPropagation = vi.fn();
    for (const hear of s.hears("pointerdown"))
      hear({ ...press, stopPropagation });
    return !stopPropagation.mock.calls.length;
  };
  await s.point(s.nth(0), 1, 1000);
  await s.point(s.button("b-mem-back"), 1, 2000);
  expect(s.layers()).toHaveLength(1);
  expect([await down(2400), await down(2600)]).toEqual([false, true]);
  // On the graph itself any two go on.
  await s.point(s.nth(0).parentNode as Part, 1, 3000);
  expect(await down(3100)).toBe(true);
});

it("selects a word at a double click in the page", async () => {
  const s = await opened();
  await s.row(0);
  for (const n of [1, 2, 3])
    expect(await s.point(s.one("mp-text"), n)).toBe(true);
});

it("says that the start of a similar memory is not all of it", async () => {
  const start = async (content: string) => {
    answers = (id, route) =>
      route === "graph" ? around(2) : memory(id, { content });
    const s = await opened();
    await s.row(0);
    const said = s.rows()[0].split("codex")[0];
    await end();
    return said;
  };
  const whole = "a".repeat(220);
  expect(await start(whole)).toBe(whole);
  expect(await start(`${whole}b`)).toBe(`${whole}…`);
  // A character of two units is one, and is not cut in two.
  const faces = "😀".repeat(220);
  expect(await start(faces)).toBe(faces);
  expect(await start(`a${faces}`)).toBe(`a${"😀".repeat(219)}…`);
});

it("has a line under its bar while the text goes under that", async () => {
  const s = await opened();
  await s.row(0);
  const text = s.one("mp-in") as Part & { scrollTop: number };
  const scroll = (to: number) =>
    act(async () => {
      text.scrollTop = to;
      for (const hear of text.hears.scroll)
        hear({ type: "scroll", target: text });
      return text.attributes.class;
    });
  await scroll(9);
  expect(s.one("scrolled")).toBe(text);
  await scroll(0);
  expect(s.one("scrolled")).toBeUndefined();
});

it("does not have what is under a page seen through it", () => {
  // It is out of reach without this, but is drawn.
  const css = readFileSync("src/memoryPage/memoryPage.css", "utf8");
  expect(css).toMatch(/\.layer\[inert\] \{\s*visibility: hidden;/);
});

it("waits until the store can be read", async () => {
  const s = await opened();
  await s.row(0);
  await s.draw({ ready: false });
  expect(s.inert()).toEqual([false]);
  asked = [];
  await s.draw({ ready: true });
  expect(s.inert()).toEqual([true, false]);
  expect(asked[0]).toBe("memory 1");
});

it("says that the memory was deleted, and offers nothing to do with it", async () => {
  answers = () => refusal(404);
  const s = await opened();
  await s.row(0);
  expect(s.text()).toBe(WORDS.to.list + SAYS.gone);
  expect(asked).toEqual(["memory 1"]);
});

it("reads again what could not be read, and keeps the keyboard", async () => {
  answers = () => refusal(500);
  const s = await opened();
  await s.row(0);
  expect(s.text()).toBe(`${WORDS.to.list}${SAYS.failed}再読み込み`);
  answers = (id, route) => (route === "graph" ? refusal(500) : memory(id));
  await s.press("b-mem-again");
  expect(s.focused()).toBe(s.one("mp-in"));
  expect(s.one("mp-text")?.textContent).toBe("text 1");
  // What failed now is only what is under it.
  expect(s.text()).toMatch(`${WORDS.similar}${WORDS.similarFailed}再読み込み`);
  answers = (id, route) => (route === "graph" ? around(2) : memory(id));
  await s.press("b-mem-similar-again");
  expect(s.focused()).toBe(s.one("mp-in"));
  expect(s.rows()).toHaveLength(1);
});

it("says that it reads only where that takes a while", async () => {
  answers = () => new Promise(() => {});
  const s = await opened();
  await s.row(0);
  expect(s.text()).toBe(WORDS.to.list + SAYS.loading);
  // The style that has it come late.
  expect(s.one("pg-late")?.textContent).toBe(SAYS.loading);
});

it("says why no similar memory is shown", async () => {
  answers = (id, route) => (route === "graph" ? around() : memory(id));
  const s = await opened();
  await s.row(0);
  expect(s.one("mp-none")?.textContent).toBe(WORDS.noSimilar);
  expect(s.text()).not.toMatch(new RegExp(`${WORDS.similar}$`));
  await s.press("b-mem-back");
  answers = (id, route) =>
    route === "graph" ? { has_vector: false, links: [] } : memory(id);
  await s.row(0);
  expect(s.one("mp-none")?.textContent).toBe(WORDS.noVector);
});

it("drops an answer that comes after the page was left", async () => {
  const come: Record<number, (m: Memory) => void> = {};
  answers = (id, route) =>
    route === "graph"
      ? around()
      : new Promise((yes) => {
          come[id] = yes;
        });
  const s = await opened();
  await s.row(0);
  await s.press("b-mem-back");
  await s.row(1);
  await act(async () => come[1](memory(1)));
  expect(s.one("mp-text")).toBeUndefined();
  await act(async () => come[7](memory(7)));
  expect(s.one("mp-text")?.textContent).toBe("text 7");
});

it("copies the text, and says for a moment whether it did", async () => {
  vi.mocked(copyText).mockResolvedValue(true);
  const s = await opened();
  await s.row(1);
  const said = () => s.alone()[0];
  const shown = () =>
    s
      .one("mp-copy")
      ?.children.filter((p) => p.attributes.class !== "off")
      .map((p) => p.textContent);
  expect([said(), shown()]).toEqual(["", [WORDS.copy]]);
  await s.press("b-mem-copy");
  expect(copyText).toHaveBeenLastCalledWith("text 7");
  expect([said(), shown()]).toEqual([WORDS.copied, [WORDS.copied]]);
  await s.wait(1500);
  vi.mocked(copyText).mockResolvedValue(false);
  await s.press("b-mem-copy");
  expect([said(), shown()]).toEqual([WORDS.copyFailed, [WORDS.copyFailed]]);
  // The moment of the press before does not cut this one's short.
  await s.wait(1500);
  expect(said()).toBe(WORDS.copyFailed);
  await s.wait(600);
  expect([said(), shown()]).toEqual(["", [WORDS.copy]]);
});

it("has the graph show the memory of the page that is open", async () => {
  const s = await opened();
  await s.row(0);
  await s.row(1);
  await s.press("b-mem-graph");
  expect(s.onGraph.mock.calls).toEqual([[3]]);
  // The graph's screen comes with it.
  await act(async () => {
    pages.toGraph("network", 3);
    s.draw({ at: "network", screen: "network" });
  });
  expect([pages.pages, pages.onGraph]).toEqual([[], { id: 3 }]);
  await act(async () => pages.shownOnGraph());
  expect(pages.onGraph).toBeNull();
  // One the graph was not yet drawn for is forgotten with a search.
  await act(async () => pages.toGraph("network", 3));
  await act(async () => pages.drop());
  expect(pages.onGraph).toBeNull();
});

/** A window with the list of the episodes. */
const listed = (first: Partial<Window> = {}) => {
  opens = "openEpisode";
  return opened({ at: "episodes", screen: "episodes", ...first });
};

it("opens an episode by the same rules, with nothing to do with the graph", async () => {
  const summary = `<b>1</b>\n\n  ${"長".repeat(5000)}\nend`;
  answers = (id) => episode(id, { summary });
  vi.mocked(copyText).mockResolvedValue(true);
  const s = await listed();
  const under = s.layers()[0].children[0];
  await s.row(1);
  // Neither what is around it nor another record.
  expect(asked).toEqual(["episode 7"]);
  expect(s.inert()).toEqual([true, false]);
  expect(s.focused()).toBe(s.one("mp-in"));
  expect(s.one("mp-text")?.textContent).toBe(summary);
  expect(s.one("mp-text")?.children).toEqual([]);
  expect(s.bar()).toEqual([
    WORDS.to.episodes,
    expect.stringContaining(WORDS.copy),
  ]);
  expect(s.text()).not.toContain(WORDS.similar);
  expect(s.one("mp-none")).toBeUndefined();
  await s.press("b-mem-copy");
  expect(copyText).toHaveBeenLastCalledWith(summary);
  asked = [];
  expect(await s.key()).toBe(true);
  expect(s.inert()).toEqual([false]);
  expect(s.layers()[0].children[0]).toBe(under);
  expect(s.focused()?.textContent).toContain("row 7");
  expect(asked).toEqual([]);
  await s.row(0);
  await s.draw({ searched: true });
  expect(s.bar()[0]).toBe(WORDS.to.search);
  await s.press("b-mem-back");
  expect(s.focused()?.textContent).toContain("row 1");
});

it("says when the conversation was, and only what is known of it", async () => {
  const start_time = "2026-12-24T23:10:00Z";
  const end_time = "2026-12-25T01:20:00Z";
  const s = await listed();
  /** The line above the text, and the facts under it. */
  const said = async (more: Partial<Episode>) => {
    answers = (id) => episode(id, more);
    await s.row(0);
    const facts = s.one("mp-facts")?.children.map((p) => p.textContent);
    const by = s.one("mp-by")?.textContent;
    await s.press("b-mem-back");
    return [by, ...(facts ?? [])];
  };
  const number = [WORDS.number, "ep:1"].join("");
  expect(
    await said({
      start_time,
      end_time,
      keywords: "a, b  c",
      project_id: "p",
      channel: "c",
    }),
  ).toEqual([
    `codex${WORDS.ended} 2026-12-25 10:20`,
    `${WORDS.started}2026-12-25 08:10`,
    `${WORDS.ended}2026-12-25 10:20`,
    `${WORDS.keywords}a, b  c`,
    `${WORDS.project}p`,
    `${WORDS.channel}c`,
    number,
  ]);
  expect(await said({ start_time })).toEqual([
    `codex${WORDS.started} 2026-12-25 08:10`,
    `${WORDS.started}2026-12-25 08:10`,
    number,
  ]);
  // The time it was stored is not that of the conversation.
  expect(await said({})).toEqual([
    `codex${WORDS.stored} 2026-12-25 12:00`,
    number,
  ]);
});

it("says of an episode what became of it", async () => {
  const says = WORDS.instead.episode;
  const back = WORDS.to.episodes;
  answers = () => refusal(404);
  const s = await listed();
  await s.row(0);
  expect(s.text()).toBe(back + says.gone);
  await s.press("b-mem-back");
  let come: (e: Episode) => void = () => {};
  answers = () => refusal(500);
  await s.row(0);
  expect(s.text()).toBe(`${back}${says.failed}再読み込み`);
  answers = () =>
    new Promise((yes) => {
      come = yes as typeof come;
    });
  await s.press("b-mem-again");
  expect(s.focused()).toBe(s.one("mp-in"));
  expect(s.text()).toBe(back + says.loading);
  await act(async () => come(episode(1)));
  expect(s.one("mp-text")?.textContent).toBe("summary 1");
});
