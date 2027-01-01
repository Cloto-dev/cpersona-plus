// @ts-expect-error type error without @types/node package
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { W as SAYS } from "../words";
import { mountGraph } from "./graphView";
import { Drawn } from "./testPane";

vi.mock("../platform", () => ({ inApp: false }));
const motion = vi.hoisted(() => {
  const motion = { matches: false };
  vi.stubGlobal("matchMedia", () => motion);
  return motion;
});

/** Three memories of one agent, two of them alike. Where each is was kept before. */
const POS = {
  "a:x": [0, 0],
  "m:1": [900, 0],
  "m:2": [900, 60],
  "m:3": [-900, 0],
};
const network = {
  view: "",
  total: 3,
  shown: 3,
  nodes: [
    { id: "a:x", kind: "agent", agent: "x" },
    ...[1, 2, 3].map((mem) => ({
      ...{ id: `m:${mem}`, kind: "memory", mem, agent: "x" },
      timestamp: `2026-12-0${mem}T00:00:00Z`,
    })),
  ],
  links: [{ s: "m:1", t: "m:2", kind: "similar", w: 0.8 }],
};
const text = (content: string) => ({ content, recall_count: 2 });
const TEXTS = { 1: text("one"), 2: text("two"), 3: text("three") };
const W = 800;
const H = 600;

/** The graph's own state, as far as these tests look at it. */
interface Core {
  sel: { mem?: number; x: number; y: number } | null;
  view: { k: number; x: number; y: number };
  toScreen: (x: number, y: number) => [number, number];
}

let now: number;
let frames: ((now: number) => void)[];
let page: { activeElement: unknown };
let end = () => {};
beforeEach(() => {
  now = 1000;
  frames = [];
  motion.matches = false;
  page = Object.assign(new EventTarget(), {
    activeElement: null,
    documentElement: { dataset: {} },
    createElement: (tag: string) => new Drawn(tag, page),
    querySelectorAll: () => [],
  });
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", { devicePixelRatio: 2 });
  vi.stubGlobal("matchMedia", () => motion);
  vi.stubGlobal("performance", { now: () => now });
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => frames.push(f));
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));
  const Watches = class {
    observe() {}
    disconnect() {}
  };
  vi.stubGlobal("MutationObserver", Watches);
  vi.stubGlobal("ResizeObserver", Watches);
  const Path = class {
    moveTo() {}
    lineTo() {}
    arc() {}
  };
  vi.stubGlobal("Path2D", Path);
  const kept = JSON.stringify({ heat: 0, pos: POS });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => (key === "layout" ? kept : null),
    setItem() {},
  });
});
afterEach(() => {
  end();
  vi.unstubAllGlobals();
});

function mounted() {
  const pane = Object.assign(new Drawn("div", page), {
    clientWidth: W,
    clientHeight: H,
  });
  const onOpen = vi.fn();
  const graph = mountGraph(pane as never, network as never, {
    layoutKey: "layout",
    cap: { cap: false, prio: true, n: 100 },
    onOpen,
  });
  end = graph.destroy;
  const core = (pane as unknown as { _core: Core })._core;
  const one = (selector: string) => pane.querySelector(selector) as Drawn;
  const card = one(".d1-callout");
  Object.assign(card, { offsetWidth: 276, offsetHeight: 130 });
  /** Draws a frame after `ms` more. */
  const frame = (ms = 16) => {
    now += ms;
    for (const f of frames.splice(0)) f(now);
  };
  frame();
  return {
    ...{ graph, core, one, card, frame, onOpen },
    /** Draws until nothing moves. */
    rest: () => {
      for (let i = 0; frames.length; i++) {
        if (i > 200) throw new Error("does not come to rest");
        frame();
      }
    },
    /** Where the chosen point is on the pane. */
    at: () => {
      const { x, y } = core.sel as { x: number; y: number };
      return core.toScreen(x, y).map(Math.round);
    },
    place: () => `${card.style.left} ${card.style.top}`,
  };
}

it("shows a memory chosen and in the middle, and what is known of it", () => {
  const g = mounted();
  g.graph.tell(TEXTS as never);
  expect(g.core.view.k).toBeLessThan(1.2);
  g.graph.centre(1);
  g.rest();
  expect(g.core.sel?.mem).toBe(1);
  expect(g.core.view.k).toBe(1.2);
  expect(g.at()).toEqual([W / 2, H / 2]);
  expect(g.one(".mn-tx").textContent).toBe("one");
  expect(g.one(".gs-none").textContent).toBe("");
});

it("does not count the similar memories, as the page lists only the nearest", () => {
  const g = mounted();
  g.graph.tell(TEXTS as never);
  g.graph.pick(1);
  expect(g.one(".mn-mt").textContent).toContain("想起2回");
  expect(g.one(".mn-mt").textContent).not.toContain("類似");
  expect(g.card.textContent).not.toContain("件");
});

it("ends the list of agents above what is at the bottom, and has it scroll", () => {
  const css = readFileSync("src/graph/graph.css", "utf8");
  const ends = [...css.matchAll(/\.ag-roster \{([^}]*top:[^}]*)\}/g)].map(
    ([, rules]) =>
      Number(/max-height: calc\(100% - (\d+)px\)/.exec(rules)?.[1]) -
      Number(/top: (\d+)px/.exec(rules)?.[1]),
  );
  // In a narrow window it begins lower.
  expect(ends).toEqual([54, 54]);
  expect(css).toMatch(/\n\.ag-roster \{[^}]*overflow-y: auto;/);
  // Its rows would else be pressed together before it scrolls.
  expect(css).toMatch(/\n\.ag-row \{[^}]*flex: none;/);
});

it("names its screen, and says of an agent what the profile screen does", () => {
  const g = mounted();
  expect(g.one("h1").textContent).toBe("グラフビュー");
  g.one(".ag-row").hear("click");
  expect(g.card.textContent).toBe(
    "x記憶3件最新: 2026-12-03プロフィールでアイコンを変更",
  );
});

it("says of a memory it does not have that it is not drawn, and chooses none", () => {
  const g = mounted();
  g.graph.centre(1);
  g.rest();
  const view = { ...g.core.view };
  g.graph.centre(99);
  g.rest();
  expect(g.one(".gs-none").textContent).toBe(SAYS.memory.page.notDrawn);
  expect(g.core.sel).toBeNull();
  expect(g.core.view).toEqual(view);
  g.graph.centre(2);
  expect(g.one(".gs-none").textContent).toBe("");
});

it("does with the card's buttons what they say", () => {
  const g = mounted();
  g.graph.pick(3);
  g.rest();
  expect(g.at()).not.toEqual([W / 2, H / 2]);
  g.one("[data-mnact=centre]").hear("click");
  g.rest();
  expect(g.at()).toEqual([W / 2, H / 2]);
  expect(g.onOpen).not.toHaveBeenCalled();
  g.one("[data-mnact=open]").hear("click");
  const [[mem, from]] = g.onOpen.mock.calls;
  expect(mem).toBe(3);
  // The button that is there by then.
  g.graph.tell(TEXTS as never);
  expect(from()).toBe(g.one("[data-mnact=open]"));
});

it("leaves the keyboard on the card's button as the texts come", () => {
  const g = mounted();
  g.graph.centre(1);
  for (const which of ["open", "centre"]) {
    const button = g.one(`[data-mnact=${which}]`);
    button.focus();
    g.graph.tell(TEXTS as never);
    const now = g.one(`[data-mnact=${which}]`);
    expect(now).not.toBe(button);
    expect(page.activeElement).toBe(now);
  }
  // But does not take it.
  const field = new Drawn("input", page);
  field.focus();
  g.graph.tell(TEXTS as never);
  expect(page.activeElement).toBe(field);
});

it("has the card away while the view moves, and in one place once it is there", () => {
  const g = mounted();
  g.graph.pick(3);
  g.rest();
  expect(g.card.style.opacity).toBe("1");
  const before = g.place();
  g.graph.centre(1);
  const seen = new Set<string>();
  g.frame();
  while (frames.length) {
    // The brackets around the point go with it.
    expect(g.one("canvas").strokes).toContain("arcTo");
    if (g.card.style.opacity !== "0") seen.add(g.place());
    // Nor is it pressed, or gone, where the keyboard would go with it.
    else {
      expect(g.card.style.pointerEvents).toBe("none");
      expect(g.card.classList.contains("open")).toBe(true);
      expect(g.place()).toBe(before);
    }
    g.one("canvas").strokes = [];
    g.frame();
  }
  expect(g.card.style.opacity).toBe("1");
  expect(g.card.style.pointerEvents).toBe("");
  expect([...seen]).toEqual([g.place()]);
  expect(g.place()).not.toBe(before);
});

it("has the card back where the user stops the move", () => {
  const g = mounted();
  g.graph.centre(1);
  g.frame();
  g.frame();
  expect(g.card.style.opacity).toBe("0");
  g.one("canvas").hear("wheel", { deltaY: 0, clientX: 9, clientY: 9 });
  const view = { ...g.core.view };
  g.rest();
  expect(g.core.view).toEqual(view);
  expect(g.card.style.opacity).toBe("1");
});

it("does not have the card go where motion is reduced", () => {
  motion.matches = true;
  const g = mounted();
  g.graph.centre(1);
  g.frame();
  expect(g.at()).toEqual([W / 2, H / 2]);
  expect(g.card.style.opacity).toBe("1");
});
