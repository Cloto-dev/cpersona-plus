import { describe, expect, it } from "vitest";
import { Ledger } from "./ledger";
import { advance, begun, type Run, type RunEvent } from "./machine";

const play = (run: Run, ...events: RunEvent[]) => events.reduce(advance, run);
const start = play(begun({ apps: [], agreed: true }), {
  type: "begin",
  job: "runtime",
});
const python = (run: Run, done: number) =>
  play(run, {
    type: "runtime",
    progress: { stage: "python", done, total: 60e6, unit: "bytes" },
  });
const checking = play(
  start,
  { type: "done", job: "runtime" },
  { type: "begin", job: "model" },
  { type: "done", job: "model" },
  { type: "begin", job: "check" },
);

describe("the ledger", () => {
  it("goes on in violet for as long as a screen waits", () => {
    const ledger = Ledger.waiting();
    for (let i = 0; i < 20; i++) ledger.move(0.1, false);
    expect(ledger.drawn).toBeCloseTo(20);
    expect([ledger.kind(0), ledger.kind(19)]).toEqual(["violet", "violet"]);
    expect([ledger.glow(99, false), ledger.still(99, false)]).toEqual([
      1,
      false,
    ]);
    // Without motion it is drawn once and left.
    expect(ledger.still(99, true)).toBe(true);
  });

  it("has a leaf for each 6 MB that came in, and none for time alone", () => {
    const ledger = new Ledger();
    ledger.feed(start, 0);
    ledger.move(5, false);
    expect(ledger.made).toBe(0);
    ledger.feed(python(start, 12e6), 5);
    ledger.feed(python(start, 30e6), 6);
    expect(ledger.made).toBe(5);
    ledger.move(60, false);
    expect(ledger.drawn).toBe(5);
    expect(ledger.still(66, false)).toBe(true);
  });

  it("has a leaf for each package, after the bytes", () => {
    const ledger = new Ledger();
    ledger.feed(python(start, 12e6), 0);
    const packages = (done: number) =>
      play(start, {
        type: "runtime",
        progress: { stage: "packages", done, total: 39, unit: "packages" },
      });
    ledger.feed(packages(0), 1);
    ledger.feed(packages(7), 2);
    expect(ledger.made).toBe(9);
    expect(ledger.stages).toEqual([
      { row: "python", from: 0 },
      { row: "cpersona", from: 2 },
    ]);
  });

  it("counts what is fetched again after a failure, and takes nothing back", () => {
    const ledger = new Ledger();
    ledger.feed(python(start, 30e6), 0);
    const failed = play(start, {
      type: "failed",
      job: "runtime",
      row: "python",
      problem: { reason: "network", detail: "" },
    });
    ledger.feed(failed, 1);
    expect(ledger.made).toBe(5);
    const again = play(
      failed,
      { type: "retry" },
      { type: "begin", job: "runtime" },
    );
    ledger.feed(python(again, 0), 2);
    expect(ledger.made).toBe(5);
    ledger.feed(python(again, 12e6), 3);
    expect(ledger.made).toBe(7);
  });

  it("goes on by itself only in a stage without an amount, and not in reduced motion", () => {
    const ledger = new Ledger();
    ledger.feed(checking, 0);
    ledger.move(1, false);
    expect(ledger.made).toBeCloseTo(10);
    expect(ledger.kind(3)).toBe("violet");
    expect(ledger.still(1, false)).toBe(false);
    ledger.move(1, true);
    expect(ledger.made).toBeCloseTo(10);
    expect(ledger.still(1, true)).toBe(true);
  });

  it("settles once the run stops, and is then still", () => {
    const ledger = new Ledger();
    ledger.feed(checking, 0);
    ledger.move(1, false);
    ledger.feed(
      play(checking, {
        type: "failed",
        job: "check",
        row: "check",
        problem: { reason: "hash_mismatch", detail: "" },
      }),
      1,
    );
    expect(ledger.glow(1, false)).toBe(1);
    expect(ledger.still(1, false)).toBe(false);
    ledger.move(1, false);
    expect(ledger.made).toBeCloseTo(10);
    expect(ledger.glow(2, false)).toBe(0);
    expect(ledger.still(2, false)).toBe(true);
  });
});
