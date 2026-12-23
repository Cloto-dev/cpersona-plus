import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Stores } from "../process/data";
import { type Asks, followFacts, SERVICES_MS } from "./facts";
import type { Facts } from "./summary";

const NAMES = ["app", "computer", "setup", "stores", "apps"] as const;
const stores = (running: boolean) =>
  ({ home: "/h", stores: [{ running }] }) as Stores;

interface Question {
  answer: (fact: unknown) => void;
  fail: () => void;
}

/** The facts followed with answers given by hand, and what was told last. */
function follow() {
  const asked: Record<string, Question[]> = {};
  const asks = Object.fromEntries(
    NAMES.map((name) => {
      asked[name] = [];
      const ask = () =>
        new Promise((answer, fail) => asked[name].push({ answer, fail }));
      return [name, ask];
    }),
  ) as unknown as Asks;
  const page = new EventTarget();
  const tell = vi.fn<(facts: Facts) => void>();
  const end = followFacts(asks, tell, page);
  return {
    end,
    tell,
    focus: () => page.dispatchEvent(new Event("focus")),
    /** How often each fact was asked for. */
    times: () => NAMES.map((name) => asked[name].length),
    answer: async (name: keyof Facts, question: number, fact: unknown) => {
      asked[name][question].answer(fact);
      await vi.advanceTimersByTimeAsync(0);
    },
    fail: async (name: keyof Facts, question: number) => {
      asked[name][question].fail();
      await vi.advanceTimersByTimeAsync(0);
    },
    facts: () => tell.mock.lastCall?.[0],
  };
}

describe("followFacts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("tells each fact as it comes, and waits for no other", async () => {
    const f = follow();
    expect(f.times()).toEqual([1, 1, 1, 1, 1]);
    await f.answer("app", 0, "0.1.0");
    expect(f.facts()).toEqual({ app: "0.1.0" });
    await f.fail("setup", 0);
    await f.answer("stores", 0, stores(true));
    expect(f.facts()).toEqual({ app: "0.1.0", stores: stores(true) });
  });

  it("asks for each again when the window gets the focus", async () => {
    const f = follow();
    await f.answer("setup", 0, { state: "not_set_up" });
    f.focus();
    expect(f.times()).toEqual([2, 2, 2, 2, 2]);
    await f.answer("setup", 1, { state: "ready", version: "2.7.0b1" });
    expect(f.facts()?.setup?.state).toBe("ready");
  });

  it("forgets a fact that cannot be had any more, and no other", async () => {
    const f = follow();
    await f.answer("app", 0, "0.1.0");
    await f.answer("stores", 0, stores(true));
    f.focus();
    await f.fail("stores", 1);
    expect(f.facts()).toEqual({ app: "0.1.0" });
  });

  it("drops an answer to an older question", async () => {
    const f = follow();
    f.focus();
    await f.answer("stores", 1, stores(false));
    await f.answer("stores", 0, stores(true));
    expect(f.facts()).toEqual({ stores: stores(false) });
    await f.answer("apps", 1, []);
    await f.fail("apps", 0);
    expect(f.facts()?.apps).toEqual([]);
  });

  it("looks at the services again while the window stays open", async () => {
    const f = follow();
    // The next look waits for the answer, however late.
    await vi.advanceTimersByTimeAsync(SERVICES_MS * 3);
    expect(f.times()).toEqual([1, 1, 1, 1, 1]);
    for (const name of NAMES) await f.answer(name, 0, undefined);
    await vi.advanceTimersByTimeAsync(SERVICES_MS);
    expect(f.times()).toEqual([1, 1, 1, 2, 1]);
    // Also after a look that failed.
    await f.fail("stores", 1);
    expect(f.facts()).toEqual({ stores: undefined });
    await vi.advanceTimersByTimeAsync(SERVICES_MS);
    expect(f.times()).toEqual([1, 1, 1, 3, 1]);
    // A focus in between does not start a second row of looks.
    await f.answer("stores", 2, stores(true));
    f.focus();
    await f.answer("stores", 3, stores(false));
    await vi.advanceTimersByTimeAsync(SERVICES_MS);
    expect(f.times()).toEqual([2, 2, 2, 5, 2]);
  });

  it("asks and tells nothing once it is ended", async () => {
    const f = follow();
    await f.answer("stores", 0, stores(true));
    f.tell.mockClear();
    f.end();
    f.focus();
    await vi.advanceTimersByTimeAsync(SERVICES_MS * 2);
    await f.answer("app", 0, "0.1.0");
    expect(f.times()).toEqual([1, 1, 1, 1, 1]);
    expect(f.tell).not.toHaveBeenCalled();
  });
});
