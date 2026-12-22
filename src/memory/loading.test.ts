import { describe, expect, it } from "vitest";
import type { Overview } from "../api";
import { type Loaded, overviewLoader } from "./loading";

const LOADING: Loaded = { state: "loading" };
const FAILED: Loaded = {
  state: "failed",
  error: { kind: "unreachable", message: "no answer" },
};
const ready = (memories: number): Loaded => ({
  state: "ready",
  data: { counts: { memories } } as Overview,
});

/** A loader whose requests are answered by hand, and what it has told so far. */
function loader() {
  const told: Loaded[] = [];
  const requests: ((answer: Loaded) => void)[] = [];
  const { load, drop } = overviewLoader(
    () => new Promise((answer) => requests.push(answer)),
    (loaded) => told.push(loaded),
  );
  const answer = async (request: number, loaded: Loaded) => {
    requests[request](loaded);
    await Promise.resolve();
  };
  const last = () => told[told.length - 1];
  return { load, drop, answer, told, last };
}

describe("overviewLoader", () => {
  it("tells that it loads, and then the answer", async () => {
    for (const answer of [ready(7), FAILED]) {
      const l = loader();
      l.load();
      expect(l.told).toEqual([LOADING]);
      await l.answer(0, answer);
      expect(l.told).toEqual([LOADING, answer]);
    }
  });

  it("tells nothing of an answer that comes after the window was closed", async () => {
    const l = loader();
    l.load();
    l.drop();
    await l.answer(0, ready(7));
    expect(l.told).toEqual([LOADING, LOADING]);
  });

  it("forgets an answer when the window is closed", async () => {
    const l = loader();
    l.load();
    await l.answer(0, ready(7));
    l.drop();
    expect(l.last()).toEqual(LOADING);
  });

  it("keeps the newest answer when an older request ends after it", async () => {
    const l = loader();
    l.load();
    l.drop();
    l.load();
    await l.answer(1, ready(9));
    await l.answer(0, FAILED);
    expect(l.last()).toEqual(ready(9));
  });

  it("does not take an older request's answer for the one it waits for", async () => {
    const l = loader();
    l.load();
    l.load();
    await l.answer(0, FAILED);
    expect(l.last()).toEqual(LOADING);
    await l.answer(1, ready(9));
    expect(l.last()).toEqual(ready(9));
  });
});
