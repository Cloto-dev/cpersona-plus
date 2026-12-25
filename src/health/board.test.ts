import { beforeEach, expect, it, vi } from "vitest";
import type { apiGet } from "../api";

vi.mock("../platform", () => ({ inApp: false }));

import { healthBoard, type Known } from "./board";

interface Ask {
  route: string;
  answer: (value: unknown) => Promise<void>;
  refuse: (e: unknown) => Promise<void>;
}
let asks: Ask[];
let known: Known;
let board: ReturnType<typeof healthBoard>;
const settle = () => new Promise<void>((go) => setTimeout(go));
const AT = new Date(2026, 11, 25, 13, 49);
const http = (status: number) => ({ kind: "http", status, message: "" });
const FINE = { issues: [] };
const STATE = { schema: 21 };

beforeEach(() => {
  asks = [];
  const get = (route: string) =>
    new Promise((yes, no) => {
      asks.push({
        route,
        answer: (value) => {
          yes(value);
          return settle();
        },
        refuse: (e) => {
          no(e);
          return settle();
        },
      });
    });
  board = healthBoard(
    get as typeof apiGet,
    (now) => {
      known = now;
    },
    () => AT,
  );
});
const routes = () => asks.map((a) => a.route);
/** The last question for `route`. */
const last = (route: string) => {
  const ask = asks.filter((a) => a.route === route).pop();
  if (!ask) throw new Error(`${route} was not asked for`);
  return ask;
};

it("asks for the facts and the check apart, so that the facts do not wait", async () => {
  board.open();
  expect(routes()).toEqual(["state", "health"]);
  await last("state").answer(STATE);
  expect(known).toEqual({
    health: { state: "checking" },
    facts: { state: "ready", now: STATE },
  });
  await last("health").answer(FINE);
  expect(known.health).toEqual({ state: "ready", answer: FINE, at: AT });
});

it("keeps the check's answer from one visit to the next, and reads the facts anew over the old", async () => {
  board.open();
  await last("state").answer(STATE);
  await last("health").answer(FINE);
  board.open();
  expect(routes()).toEqual(["state", "health", "state"]);
  expect(known.health.state).toBe("ready");
  expect(known.facts).toEqual({ state: "asking", was: STATE });
  await last("state").refuse(http(500));
  // What cannot be read now is not said to be so.
  expect(known.facts).toEqual({ state: "failed", error: http(500) });
});

it("goes on with a check the user left, and begins no second beside it", async () => {
  board.open();
  board.open();
  board.check();
  expect(routes()).toEqual(["state", "health", "state"]);
  await last("health").answer(FINE);
  expect(known.health.state).toBe("ready");
  board.check();
  expect(known.health).toEqual({ state: "checking" });
  expect(last("health")).toBe(asks[3]);
});

it("tells a check that runs already, one that is not to be seen and one that failed apart, and tries each again", async () => {
  const gone = { kind: "unreachable", message: "" };
  for (const [why, health] of [
    [http(429), { state: "busy" }],
    [http(404), { state: "hidden" }],
    [http(502), { state: "failed", error: http(502) }],
    [gone, { state: "failed", error: gone }],
  ]) {
    asks = [];
    board.open();
    await last("health").refuse(why);
    expect(known.health).toEqual(health);
    board.open();
    expect(routes()).toEqual(["state", "health", "state", "health"]);
    board.drop();
  }
});

it("does not take an answer without its findings for a store in order", async () => {
  for (const answer of [null, {}, { issues: null }]) {
    board.open();
    await last("health").answer(answer);
    // The service did answer, so it is not said that it did not.
    expect(known.health).toMatchObject({
      state: "failed",
      error: { kind: "http" },
    });
  }
  await last("state").answer(null);
  expect(known.facts).toMatchObject({
    state: "failed",
    error: { kind: "http" },
  });
});

it("forgets all of it as the window closes, and what was still to come", async () => {
  board.open();
  const [read, check] = asks;
  board.drop();
  const unasked = {
    health: { state: "checking" },
    facts: { state: "asking", was: null },
  };
  expect(known).toEqual(unasked);
  // The next opening would take it for an answer of its own.
  await check.answer(FINE);
  await read.answer(STATE);
  expect(known).toEqual(unasked);
  board.open();
  expect(routes()).toEqual(["state", "health", "state", "health"]);
  await last("health").refuse(http(429));
  expect(known.health.state).toBe("busy");
});

it("forgets as the window closes what it had told", async () => {
  board.open();
  await last("state").answer(STATE);
  await last("health").answer(FINE);
  board.drop();
  expect(known).toEqual({
    health: { state: "checking" },
    facts: { state: "asking", was: null },
  });
});

it("shows the last of two reads of the facts", async () => {
  board.open();
  board.read();
  const [early, , late] = asks;
  await late.answer(STATE);
  await early.answer({ schema: 1 });
  expect(known.facts).toEqual({ state: "ready", now: STATE });
});
