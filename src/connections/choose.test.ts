import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { Target } from "../api";
import type { Remote } from "../remotes/api";
import { drawScreen, given, HOME, WORK } from "../remotes/testScreen";
import { WORDS } from "../remotes/words";
import type { Part } from "../testPage";
import { APPS, type AppId, type Conn, type Note, type Way } from "./apps";
import { Connections } from "./Connections";

vi.hoisted(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));

const LOCAL: Target = { kind: "local" };
const at = ({ id }: Remote): Target => ({ kind: "remote", id });

let leave = async () => {};
afterEach(async () => {
  await leave();
  vi.unstubAllGlobals();
});

interface Shown {
  servers?: Remote[] | null;
  /** The place each connected app is at. */
  on?: Partial<Record<AppId, Target>>;
  busy?: AppId;
  notes?: Partial<Record<AppId, Partial<Note>>>;
}

async function screen(first: Shown) {
  const asked: [AppId, Way, Target | undefined][] = [];
  const opened: string[] = [];
  let shown = first;
  const s = await drawScreen(() => {
    const { servers, on = {}, busy, notes = {} } = shown;
    return createElement(Connections, {
      found: {
        state: "ready",
        conns: APPS.map(({ id }): Conn => {
          if (id === busy) return { state: "busy", dir: "on", from: "on" };
          return { state: on[id] ? "on" : "off" };
        }),
        notes: APPS.map(({ id }) => ({
          blocked: null,
          localBlocked: null,
          remoteBlocked: null,
          uses: on[id] ?? null,
          ...notes[id],
        })),
        set: (id, dir, to) => asked.push([id, dir, to]),
        look: async () => {},
        ask: () => {},
        cancel: () => {},
      },
      filter: "all",
      damaged: false,
      onStore: () => {},
      onSetup: () => {},
      ...(servers !== undefined && { servers }),
      onServer: (id) => opened.push(id),
    });
  });
  leave = async () => {
    await s.leave();
    leave = async () => {};
  };
  return {
    ...s,
    asked,
    opened,
    show: (next: Shown) => {
      shown = next;
      return s.draw();
    },
    choices: () => s.all((p) => p.nodeName === "SELECT").length,
  };
}

/** All of the page as it is drawn. */
const markup = (part: Part): unknown => [
  part.nodeName,
  part.own,
  part.attributes,
  part.children.map(markup),
];

it("is the same screen as ever for a user without a server", async () => {
  const on = { code: LOCAL, agy: LOCAL };
  const notes: Shown["notes"] = {
    codex: { blocked: "not_set_up", localBlocked: "not_set_up" },
    agy: { plugin: "other", undo: "ready" },
    cursor: { blocked: "other_install", switchBlocked: null },
  };
  const before = await screen({ on, notes });
  await before.press("b-cn-desktop");
  const plain = before.all((p) => p.nodeName === "MAIN").map(markup);
  expect(before.asked).toEqual([["desktop", "on", undefined]]);
  await leave();
  for (const servers of [[], null]) {
    const s = await screen({ on, notes, servers });
    expect(s.choices()).toBe(0);
    await s.press("b-cn-desktop");
    expect(s.all((p) => p.nodeName === "MAIN").map(markup)).toEqual(plain);
    // Nor does the app get a word it did not get before.
    expect(s.asked).toEqual([["desktop", "on", undefined]]);
    await leave();
  }
});

it("connects an app to the place that was chosen for it, and only at its button", async () => {
  const s = await screen({ servers: [HOME, WORK] });
  expect(s.choices()).toBe(APPS.length);
  await s.press("b-cn-code");
  await s.fill("s-to-cursor", WORK.id);
  await s.fill("s-to-codex", HOME.id);
  expect(s.asked).toEqual([["code", "on", LOCAL]]);
  expect(
    ["code", "codex", "cursor"].map((id) => s.value(`s-to-${id}`)),
  ).toEqual(["", HOME.id, WORK.id]);
  await s.press("b-cn-cursor");
  await s.press("b-cn-codex");
  expect(s.asked.slice(1)).toEqual([
    ["cursor", "on", at(WORK)],
    ["codex", "on", at(HOME)],
  ]);
});

it("takes a connected app to another place once the user agrees", async () => {
  const s = await screen({ servers: [HOME, WORK], on: { cursor: at(HOME) } });
  expect(s.value("s-to-cursor")).toBe(HOME.id);
  await s.fill("s-to-cursor", "");
  await s.press("b-mv-cursor");
  expect(s.asked).toEqual([]);
  expect(s.text()).toContain(WORDS.apps.moves("Home", WORDS.apps.here));
  await s.press("b-no-cursor");
  await s.press("b-mv-cursor");
  await s.press("b-ok-cursor");
  expect(s.asked).toEqual([["cursor", "on", LOCAL]]);
});

it("asks anew where another place is chosen while it asks", async () => {
  // Two that are called alike differ by their addresses alone.
  const servers = [HOME, WORK];
  const s = await screen({ servers, on: { cursor: LOCAL } });
  await s.fill("s-to-cursor", HOME.id);
  await s.press("b-mv-cursor");
  expect(s.has("b-ok-cursor")).toBe(true);
  await s.fill("s-to-cursor", WORK.id);
  expect(s.has("b-ok-cursor")).toBe(false);
  await s.press("b-mv-cursor");
  await s.press("b-ok-cursor");
  expect(s.asked).toEqual([["cursor", "on", at(WORK)]]);
});

it("does not choose for the user what is registered no more", async () => {
  const s = await screen({ servers: [HOME, WORK] });
  await s.fill("s-to-cursor", WORK.id);
  await s.show({ servers: [HOME] });
  expect(s.value("s-to-cursor")).toBe("");
  await s.press("b-cn-cursor");
  expect(s.asked).toEqual([["cursor", "on", LOCAL]]);
});

it("shows a server that is gone as the one in use, which cannot be chosen", async () => {
  const s = await screen({ servers: [WORK], on: { cursor: at(HOME) } });
  expect(s.value("s-to-cursor")).toBe(HOME.id);
  const options = s
    .at("s-to-cursor")
    .children.map((o) => [o.textContent, "disabled" in o.attributes]);
  expect(options).toEqual([
    [WORDS.apps.here, false],
    ["Work", false],
    [WORDS.apps.gone, true],
  ]);
});

it("holds the choice while the row is changed", async () => {
  const s = await screen({ servers: [HOME], on: { cursor: LOCAL } });
  await s.fill("s-to-cursor", HOME.id);
  await s.show({ servers: [HOME], on: { cursor: LOCAL }, busy: "cursor" });
  expect(s.value("s-to-cursor")).toBe(HOME.id);
  const waits = (id: AppId) => given(s.at(`s-to-${id}`)).disabled;
  expect([waits("cursor"), waits("agy")]).toEqual([true, false]);
});

it("leads to the server where that is what helps", async () => {
  const out: Remote = { ...HOME, signed_in: "expired", kept: null };
  const s = await screen({ servers: [out], on: { cursor: at(out) } });
  await s.press("b-sv-cursor");
  expect([s.opened, s.asked]).toEqual([[HOME.id], []]);
});

it("does not say where a plugin's app is to be connected when it is there already", async () => {
  const s = await screen({
    servers: [HOME],
    on: { code: at(HOME) },
    notes: { code: { plugin: "absent" } },
  });
  await s.press("b-pl-code");
  expect(s.asked).toEqual([["code", "on", undefined]]);
});
