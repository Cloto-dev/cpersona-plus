import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiGet, type Target } from "../api";
import { pickSource, useSource } from "../source";
import { blankPage, Part } from "../testPage";
import { readerOf, useOfSource } from "./ofSource";

vi.mock("../platform", () => ({ inApp: true }));
vi.mock("../api", () => ({ apiGet: vi.fn() }));

const LOCAL: Target = { kind: "local" };
const HOME: Target = { kind: "remote", id: "r_00000001" };
const nameOf = (of: Target) => (of.kind === "remote" ? of.id : "here");

let end = async () => {};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { page, window } = blankPage();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", page);
});
afterEach(async () => {
  await end();
  pickSource(LOCAL);
  vi.unstubAllGlobals();
});

/** A screen that tells `drawn` what it has of the source each time it is drawn. */
function Screen(props: {
  make: (of: Target, tell: (known: string) => void) => string;
  drawn: string[];
}) {
  const { known } = useOfSource(useSource(), "nothing", props.make);
  props.drawn.push(known);
  return null;
}

/** That screen, and what was made for each source. */
async function screen() {
  const made: string[] = [];
  const tells: Record<string, (known: string) => void> = {};
  const drawn: string[] = [];
  const make = (of: Target, tell: (known: string) => void) => {
    made.push(nameOf(of));
    tells[nameOf(of)] = tell;
    return nameOf(of);
  };
  const root = createRoot(new Part("DIV", document) as never);
  await act(async () => root.render(createElement(Screen, { make, drawn })));
  end = async () => {
    await act(async () => root.unmount());
    end = async () => {};
  };
  return {
    made,
    tell: (of: Target, known: string) =>
      act(async () => tells[nameOf(of)](known)),
    pick: (of: Target) => act(async () => pickSource(of)),
    now: () => drawn[drawn.length - 1],
    drawn,
  };
}

it("has nothing of the source before, not for one drawing either", async () => {
  const s = await screen();
  await s.tell(LOCAL, "memories here");
  expect(s.now()).toBe("memories here");
  s.drawn.length = 0;
  await s.pick(HOME);
  expect([...new Set(s.drawn)]).toEqual(["nothing"]);
});

it("does not take what comes late of one source for what is shown of another", async () => {
  const s = await screen();
  await s.pick(HOME);
  await s.tell(HOME, "memories there");
  await s.tell(LOCAL, "late");
  expect(s.now()).toBe("memories there");
  // What was made for a source is there again with it, and has its own to tell.
  await s.pick(LOCAL);
  expect(s.now()).toBe("nothing");
  await s.tell(LOCAL, "memories here");
  expect(s.now()).toBe("memories here");
  expect(s.made).toEqual(["here", "r_00000001"]);
});

it("reads of its own source after another is chosen", () => {
  const read = readerOf(HOME);
  pickSource(LOCAL);
  read("memory", { id: "1" });
  expect(vi.mocked(apiGet).mock.calls).toEqual([["memory", { id: "1" }, HOME]]);
});
