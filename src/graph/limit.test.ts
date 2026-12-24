import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { countOf, keepLimit, readLimit } from "./limit";

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

const byDefault = { cap: true, prio: true, n: 1000 };

it("is what was kept, and the default before that", () => {
  expect(readLimit()).toEqual(byDefault);
  const mine = { cap: false, prio: false, n: 2500 };
  expect(keepLimit(mine)).toBe(true);
  expect(readLimit()).toEqual(mine);
});

it("takes from what is kept only what a setting can be", () => {
  for (const [text, limit] of [
    ["not JSON", byDefault],
    ["{}", byDefault],
    ['{"n":"9"}', byDefault],
    ['{"n":7}', { ...byDefault, n: 100 }],
    // The prototype went further than the memories the service gives.
    ['{"n":100000,"prio":false}', { cap: true, prio: false, n: 5000 }],
  ] as const) {
    kept.set("cpp-gcap", text);
    expect(readLimit(), text).toEqual(limit);
  }
});

it("is a whole number from 100 to 5,000", () => {
  expect(["99", "100", "1234.4", "5000", "5001", "x"].map(countOf)).toEqual([
    100, 100, 1234, 5000, 5000, 100,
  ]);
});

it("says when it could not be kept", () => {
  vi.stubGlobal("localStorage", {
    setItem: () => {
      throw new Error("full");
    },
  });
  expect(keepLimit(byDefault)).toBe(false);
});
