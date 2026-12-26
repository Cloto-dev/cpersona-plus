import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { apiGet } from "../api";
import { blankPage, Part } from "../testPage";
import { Graph } from "./Graph";

vi.hoisted(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));
vi.mock("../platform", () => ({ inApp: false }));
vi.mock("../agentMark", () => ({ useDark: () => false }));
vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  apiGet: vi.fn(),
}));
const mounted = vi.hoisted(() => ({ n: 0 }));
vi.mock("./graphView", () => ({
  mountGraph: () => {
    mounted.n++;
    return { tell() {}, search() {}, pick() {}, destroy() {} };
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
    root.render(createElement(Graph, { store: "/s.db", onProfile() {} })),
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
