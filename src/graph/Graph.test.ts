import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiGet } from "../api";
import type { GraphSearch } from "../search/useSearch";
import { blankPage, Part } from "../testPage";
import { Graph } from "./Graph";

vi.hoisted(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));
vi.mock("../platform", () => ({ inApp: false }));
vi.mock("../agentMark", () => ({ useDark: () => false }));
vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  apiGet: vi.fn(),
}));
const mounted = vi.hoisted(() => ({
  n: 0,
  /** What the graph was told, in order. */
  told: [] as unknown[][],
  /** The button of the card of what is chosen. */
  card: null as unknown,
}));
vi.mock("./graphView", () => ({
  mountGraph: (
    _: unknown,
    __: unknown,
    does: { onOpen: (...of: unknown[]) => void },
  ) => {
    mounted.n++;
    const { told } = mounted;
    return {
      tell() {},
      search: (...of: unknown[]) => told.push(["search", ...of]),
      pick: (id: number) => told.push(["pick", id]),
      centre: (id: number) => told.push(["centre", id]),
      destroy() {},
      ...does,
    };
  },
}));
afterEach(() => vi.unstubAllGlobals());

it("says that there is nothing to draw, and reads the graph again at the press", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const { page, window } = blankPage();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", page);
  let nodes: object[] = [];
  vi.mocked(apiGet).mockImplementation((async (route: string) =>
    route === "graph"
      ? { view: "", total: 1, shown: nodes.length, nodes, links: [] }
      : { total: 0, rows: [] }) as typeof apiGet);
  const place = new Part("DIV", page);
  const root = createRoot(place as never);
  await act(async () =>
    root.render(
      createElement(Graph, {
        store: "/s.db",
        onProfile() {},
        onOpen() {},
        centre: null,
        onCentred() {},
      }),
    ),
  );
  expect(place.textContent).toBe(
    "グラフビューグラフに表示できる記憶はありません再読み込み",
  );
  expect(mounted.n).toBe(0);
  nodes = [{ id: "m1", kind: "memory", mem: 1 }];
  const target = place.find((p) => p.id === "b-graph-again");
  await act(async () => {
    for (const hear of place.listeners) hear({ type: "click", target });
  });
  expect([mounted.n, place.textContent]).toEqual([1, ""]);
  await act(async () => root.unmount());
});

describe("a memory to show in the middle", () => {
  const lit = (query: string) => ({ query, ids: [1], notes: [] });
  let place: Part;
  let props: Record<string, unknown>;
  let draw: (more?: Record<string, unknown>) => Promise<void>;
  let end = async () => {};
  /** Has the network come. */
  let come: () => void;
  const onCentred = vi.fn();
  const search = (more: Partial<GraphSearch>) => ({
    search: { lit: null, pick: null, query: "", error: null, ...more },
  });
  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const { page, window } = blankPage();
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", Object.assign(page, { body: {} }));
    mounted.told.length = 0;
    onCentred.mockClear();
    mounted.card = new Part("BUTTON", page);
    Object.assign(Part.prototype, { querySelector: () => mounted.card });
    vi.mocked(apiGet).mockImplementation((async (route: string) => {
      if (route !== "graph") return { total: 0, rows: [] };
      await new Promise<void>((yes) => {
        come = yes;
      });
      const nodes = [{ id: "m1", kind: "memory", mem: 1 }];
      return { view: "", total: 1, shown: 1, nodes, links: [] };
    }) as typeof apiGet);
    place = new Part("DIV", page);
    const root = createRoot(place as never);
    props = {
      ...{ store: "/s.db", onProfile() {}, onOpen() {} },
      ...{ centre: { id: 1 }, onCentred },
    };
    draw = (more = {}) => {
      props = { ...props, ...more };
      return act(async () => root.render(createElement(Graph, props as never)));
    };
    end = () => act(async () => root.unmount());
  });
  afterEach(async () => {
    await end();
    Reflect.deleteProperty(Part.prototype, "querySelector");
  });
  const focused = () =>
    (document as unknown as { activeElement?: unknown }).activeElement;

  it("waits for the graph, is shown once, and has the keyboard on its card", async () => {
    await draw();
    expect([mounted.told, onCentred.mock.calls]).toEqual([[], []]);
    await act(async () => come());
    expect(mounted.told).toEqual([["centre", 1]]);
    expect(onCentred).toHaveBeenCalledTimes(1);
    expect(focused()).toBe(mounted.card);
    await draw({ centre: null });
    await draw(search({ query: "q", lit: lit("q") }));
    expect(mounted.told.slice(1)).toEqual([["search", [1], "q", [], false]]);
    // Asked for again, it is shown again.
    await draw({ centre: { id: 1 } });
    expect(mounted.told[2]).toEqual(["centre", 1]);
  });

  it("does not take the keyboard from what has it by then", async () => {
    await draw();
    const field = new Part("INPUT", document);
    field.focus();
    await act(async () => come());
    expect(mounted.told).toEqual([["centre", 1]]);
    expect(focused()).toBe(field);
  });

  it("has the keyboard in the graph where there is no card", async () => {
    mounted.card = null;
    await draw();
    await act(async () => come());
    expect(focused()).toBe(place.find((p) => p.nodeName === "MAIN"));
  });

  it("comes after the results of the search that is applied, whichever come first", async () => {
    // They are there with the graph.
    await draw(search({ query: "q", lit: lit("q") }));
    await act(async () => come());
    expect(mounted.told.map(([what]) => what)).toEqual(["search", "centre"]);
  });

  it("stays in the middle as those results come, but not for another search", async () => {
    await draw(search({ query: "q" }));
    await act(async () => come());
    await draw({ centre: null });
    await draw(search({ query: "q", lit: lit("q") }));
    await draw(search({ query: "other", lit: lit("other") }));
    expect(mounted.told).toEqual([
      ["centre", 1],
      ["search", [1], "q", [], true],
      ["search", [1], "other", [], false],
    ]);
  });

  /** How the last search was told: with the view staying or not. */
  const stayed = () => mounted.told[mounted.told.length - 1][4];

  it("does not stay for the same search applied anew", async () => {
    await draw(search({ query: "q" }));
    await act(async () => come());
    await draw({ centre: null });
    await draw(search({ query: "q", lit: lit("q") }));
    expect(stayed()).toBe(true);
    // Asked for again, it can have other results.
    await draw(search({ query: "q", lit: { ...lit("q"), ids: [1, 2] } }));
    expect(stayed()).toBe(false);
    await draw(search({}));
    await draw(search({ query: "q", lit: lit("q") }));
    expect(stayed()).toBe(false);
    // Nor where its results were there as the memory was shown.
    await draw({ centre: { id: 1 } });
    await draw({ centre: null });
    await draw(search({ query: "q", lit: { ...lit("q"), ids: [1, 2] } }));
    expect(stayed()).toBe(false);
    // Nor where it was cleared before they came.
    await draw({ centre: { id: 1 }, ...search({ query: "r" }) });
    await draw({ centre: null });
    await draw(search({}));
    await draw(search({ query: "r", lit: lit("r") }));
    expect(stayed()).toBe(false);
  });

  it("stays where the results shown yet are those of the search before", async () => {
    await draw(search({ query: "r", lit: lit("q") }));
    await act(async () => come());
    await draw({ centre: null });
    await draw(search({ query: "r", lit: lit("r") }));
    expect(stayed()).toBe(true);
  });

  it("does not stay in a graph drawn again, which does not have it in the middle", async () => {
    await draw(search({ query: "q" }));
    await act(async () => come());
    await draw({ centre: null });
    const error = { kind: "http", status: 500, message: "" } as const;
    await draw(search({ query: "q", error }));
    await draw(search({ query: "q", lit: lit("q") }));
    expect(stayed()).toBe(false);
  });
});
