import { expect, it, vi } from "vitest";
import { byHand } from "../remotes/testScreen";
import type { After, Commands, UpdateState } from "./commands";
import { controller } from "./controller";
import { at, idle, offers } from "./testState";

const settle = async () => {
  for (let i = 0; i < 9; i++) await Promise.resolve();
};

/** The app's process, which answers `idle` to all. It is listened to once `listens` is over. */
function app(over: Partial<Commands> = {}, listens = Promise.resolve()) {
  let tell: (now: UpdateState) => void = () => {};
  let choose = () => {};
  const asked: string[] = [];
  const says = (what: string) => async () => {
    asked.push(what);
    return idle();
  };
  const commands: Commands = {
    state: says("state"),
    auto: says("auto"),
    check: says("check"),
    press: says("press"),
    after: async () => null,
    onState: async (to) => {
      asked.push("listen");
      tell = to;
      await listens;
    },
    onMenu: async (to) => {
      choose = to;
    },
    ...over,
  };
  return {
    asked,
    updates: controller(commands),
    event: (now: UpdateState) => tell(now),
    menu: () => choose(),
  };
}

it("listens before it asks how it stands, and does both once", async () => {
  const listens = byHand<void>();
  const { updates, asked, event } = app({}, listens.promise);
  expect(updates.get().now).toBeNull();
  updates.start(() => {});
  updates.start(() => {});
  await settle();
  expect(asked).toEqual(["listen"]);
  listens.answer();
  await settle();
  expect(asked).toEqual(["listen", "state"]);
  const heard = vi.fn();
  updates.on(heard);
  event(offers());
  expect(heard).toHaveBeenCalledTimes(1);
  expect(updates.get().now).toEqual(offers());
});

it("asks how it stands also where it cannot listen", async () => {
  const { updates } = app({ onState: () => Promise.reject("no") });
  updates.start(() => {});
  await settle();
  expect(updates.get().now).toEqual(idle());
});

it("holds what an event told against an answer that comes after it", async () => {
  const answer = byHand<UpdateState>();
  const { updates, event } = app({ press: () => answer.promise });
  updates.start(() => {});
  await settle();
  const pressed = updates.press();
  const goes = at({ kind: "downloading", version: "2.7.1", done: 5, total: 9 });
  event(goes);
  answer.answer(offers());
  await pressed;
  expect(updates.get().now).toEqual(goes);
  // Without one the answer is all there is.
  await updates.check();
  expect(updates.get().now).toEqual(idle());
});

it("tells whether the switch took what it was turned to", async () => {
  const { updates } = app({ auto: async () => idle({ auto: false }) });
  expect(await updates.auto(false)).toBe(true);
  expect(await updates.auto(true)).toBe(false);
  const { updates: refused } = app({ auto: () => Promise.reject("no") });
  expect(await refused.auto(false)).toBe(false);
});

it("says that it could not be read only while nothing is known, and asks again", async () => {
  let state: Commands["state"] = () => Promise.reject("no");
  const { updates } = app({ state: () => state() });
  updates.start(() => {});
  await settle();
  expect(updates.get()).toMatchObject({ now: null, lost: true });
  const answer = byHand<UpdateState>();
  state = () => answer.promise;
  updates.again();
  expect(updates.get().lost).toBe("asking");
  answer.answer(idle());
  await settle();
  expect(updates.get()).toMatchObject({ now: idle(), lost: false });
  state = () => Promise.reject("no");
  await updates.look();
  expect(updates.get()).toMatchObject({ now: idle(), lost: false });
});

it("keeps that an update did not go in until the user asks for something else", async () => {
  const after: After = { to: "2.7.1", went_in: false };
  for (const asks of ["check", "press"] as const) {
    const { updates, event } = app({ after: async () => after });
    updates.start(() => {});
    await settle();
    // The app looks by itself as it starts, before anyone has seen the window.
    for (const now of [at({ kind: "checking" }), offers(), idle()]) {
      event(now);
      expect(updates.get().after).toEqual(after);
    }
    await updates.auto(false);
    await updates.look();
    expect(updates.get().after).toEqual(after);
    const asked = updates[asks]();
    // Before the answer, which can take long.
    expect(updates.get().after).toBeNull();
    await asked;
    expect(updates.get().after).toBeNull();
  }
  // That one went in is no news of another.
  const went: After = { to: "2.7.1", went_in: true };
  const { updates: other } = app({ after: async () => went });
  other.start(() => {});
  await settle();
  await other.press();
  expect(other.get().after).toEqual(went);
});

it("tells of the icon's menu", async () => {
  const { updates, menu } = app();
  const chosen = vi.fn();
  updates.start(chosen);
  menu();
  expect(chosen).toHaveBeenCalledTimes(1);
});
