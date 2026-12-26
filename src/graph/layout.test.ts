import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keepLayout, readLayout, startOf } from "./layout";

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

const points = [
  { id: "m:1", x: 1.26, y: -2 },
  { id: "m:2", x: 30, y: 4 },
];

it("is where the points were left, one entry per store", () => {
  keepLayout("a", points, 0);
  expect(readLayout("a")).toEqual({
    pos: { "m:1": [1.3, -2], "m:2": [30, 4] },
    heat: 0,
  });
  expect(readLayout("b")).toEqual({ pos: {}, heat: 1 });
  kept.set("b", "not JSON");
  expect(readLayout("b")).toEqual({ pos: {}, heat: 1 });
});

it("moves nothing once it is done", () => {
  keepLayout("a", points, 0.004);
  expect(startOf(readLayout("a"), 2, 2)).toEqual({ heat: 0, hold: false });
  // As the versions before kept it.
  kept.set("a", '{"t":1,"pos":{"m:1":[1,2]}}');
  expect(startOf(readLayout("a"), 1, 1)).toEqual({ heat: 0, hold: false });
});

it("holds the known points while new ones find their places", () => {
  keepLayout("a", points, 0);
  expect(startOf(readLayout("a"), 2, 3)).toEqual({ heat: 0.3, hold: true });
});

it("goes on from where it was left before it was done", () => {
  keepLayout("a", points, 0.2);
  for (const of of [2, 3])
    expect(startOf(readLayout("a"), 2, of)).toEqual({ heat: 0.2, hold: false });
});

it("starts anew where no point is known", () => {
  keepLayout("a", points, 0);
  expect(startOf(readLayout("a"), 0, 3)).toEqual({ heat: 1, hold: false });
});

it("goes without being kept where there is no room", () => {
  vi.stubGlobal("localStorage", {
    setItem: () => {
      throw new Error("full");
    },
  });
  expect(() => keepLayout("a", points, 0)).not.toThrow();
});
