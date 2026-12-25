import { describe, expect, it } from "vitest";
import { renewal } from "./renew";

/** A renewal answered by hand, and what came of it so far. */
function made() {
  const seen: string[] = [];
  const answers: ((another: boolean) => void)[] = [];
  const failures: (() => void)[] = [];
  const over: (() => void)[] = [];
  const ready = renewal(
    () =>
      new Promise((answer, fail) => {
        seen.push("asked");
        answers.push(answer);
        failures.push(() => fail(new Error("no such command")));
      }),
    () => seen.push("again"),
    (ms) => new Promise((go) => over.push(() => (seen.push(`${ms}`), go()))),
  );
  const read = (name: string) => ready().then(() => seen.push(name));
  const settled = () => new Promise((go) => setTimeout(go));
  return { seen, answers, failures, over, read, settled };
}

describe("a read", () => {
  it("waits until the older service made way, and asks once for all who wait", async () => {
    const r = made();
    r.read("one");
    r.read("two");
    await r.settled();
    expect(r.seen).toEqual(["asked"]);
    r.answers[0](true);
    await r.settled();
    expect(r.seen).toEqual(["asked", "one", "two"]);
    // The time that ran out since changes nothing.
    r.over[0]();
    await r.settled();
    r.read("three");
    expect(r.seen).toEqual(["asked", "one", "two", "10000", "asked"]);
  });

  it("goes on when nothing can be asked", async () => {
    const r = made();
    r.read("one");
    r.failures[0]();
    await r.settled();
    expect(r.seen).toEqual(["asked", "one"]);
  });

  it("does not wait for ever, and is made again once another service runs", async () => {
    for (const another of [true, false]) {
      const r = made();
      r.read("one");
      r.over[0]();
      await r.settled();
      r.read("two");
      await r.settled();
      expect(r.seen).toEqual(["asked", "10000", "one", "two"]);
      r.answers[0](another);
      await r.settled();
      expect(r.seen.slice(4)).toEqual(another ? ["again"] : []);
    }
  });
});
