import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { blankPage, Part } from "../testPage";
import type { Health as Checked, Facts } from "./board";
import type { Issue, State } from "./data";
import { Health } from "./Health";
import { AGENTS, count, FACTS, FINDINGS, SEVERITY, WORDS } from "./words";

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
  await act(async () =>
    root.render(
      createElement(Health, {
        known: { health, facts },
        board: board as never,
        onProcess: () => did.push("process"),
      }),
    ),
  );
  end = async () => {
    await act(async () => root.unmount());
    end = async () => {};
  };
  const classed = (name: string) =>
    every(place, (p) => !!p.attributes.class?.split(" ").includes(name));
  return {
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
        (p) => p.id + ("disabled" in p.attributes ? "-" : ""),
      ),
    press: (id: string) =>
      act(async () => {
        const target = place.find((p) => p.id === id);
        if (!target) throw new Error(`no ${id}`);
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
  expect(s.icon()).toBe("hl-icon warn");
  const verdict = [
    SEVERITY.critical + count(1),
    SEVERITY.warn + count(1),
    SEVERITY.info + count(1),
  ].join(WORDS.separator);
  const last = WORDS.lastChecked(new Date(2026, 0, 2, 3, 4), new Date());
  const [checked, sheet] = s.boxes();
  expect(checked.startsWith(`${verdict}${last}${WORDS.recheck}`)).toBe(true);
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
  expect(s.boxes()[1]).toContain(FACTS.memories);
  await end();
  const busy = await screen({ state: "busy" }, facts());
  expect(busy.boxes()[0]).toBe(WORDS.busy + WORDS.busyLine + WORDS.recheck);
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
  await end();
  const few = await screen(ready(), of(8));
  expect([few.rows(), few.ids()]).toEqual([8, ["b-hl-check"]]);
});
