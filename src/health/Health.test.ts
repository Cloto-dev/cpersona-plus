import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { blankPage, Part } from "../testPage";
import { W } from "../words";
import type { Health as Checked, Facts } from "./board";
import type { Issue, State } from "./data";
import { Health } from "./Health";

const WORDS = W.health;
const {
  agents: AGENTS,
  count,
  facts: FACTS,
  findings: FINDINGS,
  severity: SEVERITY,
} = WORDS;

const platform = vi.hoisted(() => ({ inApp: true }));
vi.mock("../platform", () => platform);
vi.mock("../agentMark", () => ({ AgentMark: () => null }));

let end = async () => {};
beforeEach(() => {
  platform.inApp = true;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { page, window } = blankPage();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", page);
});
afterEach(async () => {
  await end();
  vi.unstubAllGlobals();
});

const http = (status: number) =>
  ({ kind: "http", status, message: "why" }) as const;
const ready = (...issues: Issue[]): Checked => ({
  state: "ready",
  answer: { issues },
  at: new Date(2026, 0, 2, 3, 4),
});
const STATE: State = {
  memories: { total: 5, without_embedding: 0 },
  episodes: { total: 7, without_embedding: 0 },
  schema: 21,
  calibration: null,
};
const facts = (more: Partial<State> = {}): Facts => ({
  state: "ready",
  now: { ...STATE, ...more },
});

const every = (part: Part, is: (p: Part) => boolean): Part[] => [
  ...(is(part) ? [part] : []),
  ...part.children.flatMap((c) => every(c, is)),
];

async function screen(health: Checked, facts: Facts) {
  const did: string[] = [];
  const board = {
    open: () => did.push("open"),
    check: () => did.push("check"),
    read: () => did.push("read"),
    drop: () => did.push("drop"),
  };
  const place = new Part("DIV", document);
  const root = createRoot(place as never);
  const show = (health: Checked, facts: Facts) =>
    act(async () =>
      root.render(
        createElement(Health, {
          known: { health, facts },
          board: board as never,
          onProcess: () => did.push("process"),
        }),
      ),
    );
  await show(health, facts);
  end = async () => {
    await act(async () => root.unmount());
    end = async () => {};
  };
  const classed = (name: string) =>
    every(place, (p) => !!p.attributes.class?.split(" ").includes(name));
  return {
    show,
    /** What was asked for since the screen opened. */
    did: () => did.slice(1),
    first: did[0],
    text: () => place.textContent,
    boxes: () => classed("box").map((b) => b.textContent),
    icon: () => classed("hl-icon")[0]?.attributes.class,
    findings: () =>
      classed("hl-finding").map((row) => [
        row.attributes.class.split(" ").pop(),
        ...row.children.map((c) => c.textContent),
      ]),
    warned: () => classed("w").map((p) => p.textContent),
    rows: () => every(place, (p) => p.nodeName === "TR").length - 1,
    ids: () =>
      every(place, (p) => p.nodeName === "BUTTON").map(
        (p) =>
          p.id +
          ("disabled" in p.attributes || "aria-disabled" in p.attributes
            ? "-"
            : ""),
      ),
    /** The text of all that has `role`. */
    said: (role: string) =>
      every(place, (p) => p.attributes.role === role).map((p) => p.textContent),
    /** Whether the drawing is kept from who hears the screen. */
    silent: () => classed("hl-icon")[0]?.attributes["aria-hidden"],
    focused: () => {
      const { activeElement: on } = document as unknown as {
        activeElement?: Part;
      };
      return on?.isConnected ? on : null;
    },
    press: (id: string) =>
      act(async () => {
        const target = place.find((p) => p.id === id);
        if (!target) throw new Error(`no ${id}`);
        target.focus();
        for (const hear of place.listeners) hear({ type: "click", target });
      }),
  };
}

it("tells the verdict first, and under it each finding with its severity in words", async () => {
  const s = await screen(
    ready(
      { type: "anonymous_source", severity: "info", count: 1200 },
      { type: "newer_kind", severity: "warn" },
      { type: "folder_cycle", severity: "critical", count: 2 },
    ),
    facts(),
  );
  expect(s.first).toBe("open");
  expect([s.icon(), s.silent()]).toEqual(["hl-icon warn", "true"]);
  const verdict = [
    SEVERITY.critical + count(1),
    SEVERITY.warn + count(1),
    SEVERITY.info + count(1),
  ].join("、");
  const last = WORDS.lastChecked(new Date(2026, 0, 2, 3, 4), new Date());
  const [checked, sheet] = s.boxes();
  expect(checked.startsWith(`${verdict}${last}${WORDS.recheck}`)).toBe(true);
  expect(s.said("status")).toEqual([verdict + last]);
  expect(s.findings()).toEqual([
    ["critical", SEVERITY.critical, FINDINGS.folder_cycle, count(2)],
    ["warn", SEVERITY.warn, "newer_kind"],
    ["info", SEVERITY.info, FINDINGS.anonymous_source, count(1200)],
  ]);
  // The id is shown only where there is no name.
  expect(s.text()).not.toMatch(/folder_cycle|anonymous_source/);
  expect(sheet).toContain(`${FACTS.memories}5件`);
  await s.press("b-hl-check");
  expect(s.did()).toEqual(["check"]);
});

it("says that nothing is wrong where nothing was found", async () => {
  const s = await screen(ready(), facts());
  expect(s.icon()).toBe("hl-icon ok");
  expect(s.text()).toContain(WORDS.healthy);
  expect(s.findings()).toEqual([]);
});

it("shows the facts while the check runs, whose button waits for it", async () => {
  const s = await screen({ state: "checking" }, facts());
  expect(s.boxes()[0]).toBe(WORDS.checking + WORDS.recheck);
  expect(s.ids()).toEqual(["b-hl-check-"]);
  await s.press("b-hl-check");
  expect(s.did()).toEqual([]);
  // Only a check that is over can find the store in order.
  expect([s.icon(), s.said("status")]).toEqual([
    "hl-icon info",
    [WORDS.checking],
  ]);
  expect(s.boxes()[1]).toContain(FACTS.memories);
  await end();
  const busy = await screen({ state: "busy" }, facts());
  expect(busy.boxes()[0]).toBe(WORDS.busy + WORDS.busyLine + WORDS.recheck);
  expect(busy.icon()).toBe("hl-icon info");
  await busy.press("b-hl-check");
  expect(busy.did()).toEqual(["check"]);
});

it("has no box for a check that is not to be seen", async () => {
  const s = await screen({ state: "hidden" }, facts());
  expect(s.boxes()).toHaveLength(1);
  expect(s.ids()).toEqual([]);
  expect(s.text()).toContain(FACTS.memories);
});

it("says which of the two could not be read, or both at once, and reads that again", async () => {
  const fails = { state: "failed", error: http(502) } as const;
  const one = await screen(fails, facts());
  expect(one.warned()).toEqual([WORDS.checkFailed]);
  expect(one.said("alert")).toEqual([WORDS.checkFailed]);
  await one.press("b-hl-check");
  expect(one.did()).toEqual(["check"]);
  await end();
  const other = await screen(ready(), fails);
  expect(other.warned()).toEqual([WORDS.factsFailed]);
  await other.press("b-hl-facts");
  expect(other.did()).toEqual(["read"]);
  await end();
  const gone = {
    state: "failed",
    error: { kind: "unreachable", message: "" },
  } as const;
  const both = await screen(gone, gone);
  expect([both.boxes().length, both.warned()]).toEqual([
    1,
    [WORDS.unreachable],
  ]);
  await both.press("b-hl-check");
  expect(both.did()).toEqual(["open"]);
  await end();
  // A service that answers did not fail at both for one reason.
  for (const [health, facts, said] of [
    [fails, fails, [WORDS.checkFailed, WORDS.factsFailed]],
    [gone, fails, [WORDS.unreachable, WORDS.factsFailed]],
    [fails, gone, [WORDS.checkFailed, WORDS.unreachable]],
  ] as const) {
    const apart = await screen(health, facts);
    expect(apart.warned()).toEqual(said);
    await apart.press("b-hl-check");
    await apart.press("b-hl-facts");
    expect(apart.did()).toEqual(["check", "read"]);
    await end();
  }
});

it("warns of a calibration that cannot be read, and not of one that is not there", async () => {
  const s = await screen(ready(), facts({ calibration: { unreadable: true } }));
  expect(s.warned()).toEqual([FACTS.calibrationUnreadable]);
  await end();
  expect((await screen(ready(), facts())).warned()).toEqual([]);
});

it("keeps the keyboard where it was as what it was on goes", async () => {
  const fails = { state: "failed", error: http(502) } as const;
  const s = await screen(fails, fails);
  await s.press("b-hl-check");
  // The verdict comes with a button of its own, for the same.
  await s.show({ state: "checking" }, fails);
  expect(s.focused()?.id).toBe("b-hl-check");
  await s.show(ready(), fails);
  expect(s.focused()?.id).toBe("b-hl-check");
  await s.press("b-hl-facts");
  await s.show(ready(), { state: "asking", was: null });
  expect(s.focused()?.textContent).toBe(WORDS.reading);
  await s.show(ready(), facts());
  expect(s.focused()?.textContent).toContain(FACTS.memories);
  // What has the keyboard elsewhere keeps it, and who has it nowhere is not given it.
  await s.show(ready(), fails);
  await s.press("b-hl-check");
  await s.show(ready(), facts());
  expect(s.focused()?.id).toBe("b-hl-check");
  await end();
  Object.assign(document, { activeElement: null });
  const mouse = await screen(ready(), fails);
  await mouse.show(ready(), facts());
  expect(mouse.focused()).toBe(null);
});

it("shows the facts of the last visit until the new ones come, and at first that they are read", async () => {
  const s = await screen(ready(), { state: "asking", was: STATE });
  expect(s.boxes()[1]).toContain(FACTS.memories);
  await end();
  const first = await screen(ready(), { state: "asking", was: null });
  expect(first.boxes()[1]).toBe(WORDS.reading);
});

it("leads to the process screen once, from records without a vector, in the app", async () => {
  const lacking = { total: 5, without_embedding: 3 };
  const both = facts({ memories: lacking, episodes: lacking });
  const s = await screen(ready(), both);
  expect(s.ids()).toEqual(["b-hl-check", "b-hl-process"]);
  await s.press("b-hl-process");
  expect(s.did()).toEqual(["process"]);
  await end();
  const one = await screen(ready(), facts({ episodes: lacking }));
  expect(one.boxes()[1]).toContain(
    `${FACTS.episodesWithout}3件${WORDS.openProcess}`,
  );
  await end();
  platform.inApp = false;
  const browser = await screen(ready(), both);
  expect(browser.ids()).toEqual(["b-hl-check"]);
});

it("shows the first of a long list of agents, and the rest at a press", async () => {
  const of = (n: number) =>
    facts({
      calibration: {
        agents: [...Array(n).keys()].map((i) => ({
          agent: `agent ${i}`,
          threshold: i ? 0.5 : null,
          fused_gate: 0.01,
        })),
      },
    });
  const s = await screen(ready(), of(30));
  expect(s.rows()).toBe(8);
  expect(s.text()).toContain(`agent 0${AGENTS.inherited}0.0100agent 10.500`);
  expect(s.text()).toContain(WORDS.rest(22));
  await s.press("b-hl-agents");
  expect([s.rows(), s.ids()]).toEqual([30, ["b-hl-check"]]);
  // The keyboard goes on from the first of the rest.
  expect(s.focused()?.textContent).toMatch(/^agent 80/);
  await end();
  const few = await screen(ready(), of(8));
  expect([few.rows(), few.ids()]).toEqual([8, ["b-hl-check"]]);
});
