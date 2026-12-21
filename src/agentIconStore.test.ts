import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The store reads the page's web storage and announces on the document: both are
// stood in for here, and the module is loaded afresh for each test.
const KEY = "cpp-agent-icons";
let saved: Map<string, string>;
let page: EventTarget;

beforeEach(() => {
  saved = new Map();
  page = new EventTarget();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => saved.set(k, v),
  });
  vi.stubGlobal("document", page);
  vi.resetModules();
});
afterEach(() => vi.unstubAllGlobals());

const load = () => import("./agentIconStore");

describe("agentIconStore", () => {
  it("reads the marks already kept on this computer", async () => {
    saved.set(KEY, JSON.stringify({ a: { kind: "fig", fig: "ring" } }));
    const { getIcon } = await load();
    expect(getIcon("a")).toEqual({ kind: "fig", fig: "ring" });
    expect(getIcon("b")).toEqual({ kind: "auto" });
  });
  it("keeps a chosen mark, and forgets it when the automatic one is chosen", async () => {
    const { getIcon, setIcon } = await load();
    setIcon("a", { kind: "fig", fig: "diamond" });
    expect(JSON.parse(saved.get(KEY) ?? "")).toEqual({
      a: { kind: "fig", fig: "diamond" },
    });
    expect(getIcon("a")).toEqual({ kind: "fig", fig: "diamond" });
    setIcon("a", { kind: "auto" });
    expect(JSON.parse(saved.get(KEY) ?? "")).toEqual({});
    expect(getIcon("a")).toEqual({ kind: "auto" });
  });
  it("announces each change and counts it", async () => {
    const { iconsVersion, onIcons, setIcon } = await load();
    const heard = vi.fn();
    const stop = onIcons(heard);
    const before = iconsVersion();
    setIcon("a", { kind: "fig", fig: "ring" });
    expect(heard).toHaveBeenCalledTimes(1);
    expect(iconsVersion()).not.toBe(before);
    stop();
    setIcon("a", { kind: "auto" });
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
