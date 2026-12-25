import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  APPS,
  type AppId,
  type Conn,
  type Note,
  type Plan,
  type Way,
} from "./apps";
import { Connections } from "./Connections";
import type { Found } from "./status";

vi.hoisted(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));

// The screen is one function without effects, so it is called as one here and its
// buttons are pressed by their handlers; its one state is held for it.
const state = vi.hoisted(() => ({ help: false as boolean | "looked" }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: () => [
    state.help,
    (next: (now: typeof state.help) => typeof state.help) => {
      state.help = next(state.help);
    },
  ],
}));

type Button = ReactElement<{
  id: string;
  disabled?: boolean;
  onClick?: () => void;
}>;

function buttons(node: ReactNode): Button[] {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  if (node.type === "button") return [node as Button];
  return buttons(node.props.children);
}

/** What a part of the screen says. */
function words(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(words).join("");
  if (isValidElement<{ children?: ReactNode }>(node))
    return words(node.props.children);
  return typeof node === "string" ? node : "";
}

/** The screen's buttons in these states, and what pressing them asked for. */
function screen(
  conns: Conn[],
  notes: Note[] = APPS.map(() => FREE),
  look = async () => {},
  damaged = false,
) {
  const asked: [AppId, Way | "ask" | "cancel"][] = [];
  const found: Found = {
    state: "ready",
    conns,
    notes,
    set: (id, dir) => asked.push([id, dir]),
    look,
    ask: (id) => asked.push([id, "ask"]),
    cancel: (id) => asked.push([id, "cancel"]),
  };
  let stores = 0;
  const drawn = Connections({
    found,
    filter: "all",
    damaged,
    onStore: () => stores++,
  });
  const all = buttons(drawn);
  const button = (id: string) => {
    const b = all.find((b) => b.props.id === id);
    if (!b) throw new Error(`no button ${id}`);
    return b.props;
  };
  return {
    asked,
    button,
    ids: all.map((b) => b.props.id),
    text: JSON.stringify(drawn),
    says: words(drawn),
    stores: () => stores,
  };
}

const FREE: Note = { blocked: null };
const conns = (...on: AppId[]): Conn[] =>
  APPS.map(({ id }) => ({ state: on.includes(id) ? "on" : "off" }));

describe("Connections", () => {
  it("changes the row a button is in, the way the button says", () => {
    const s = screen(conns("code", "agy"));
    expect(s.ids).toEqual([
      "b-dc-code",
      "b-cn-codex",
      "b-cn-desktop",
      "b-cn-cursor",
      "b-dc-agy",
      "b-cn-grok",
      "b-dcall",
    ]);
    s.button("b-dc-agy").onClick?.();
    s.button("b-cn-cursor").onClick?.();
    expect(s.asked).toEqual([
      ["agy", "off"],
      ["cursor", "on"],
    ]);
  });

  it("disconnects every row that may be, with すべての接続を解除", () => {
    const notes = APPS.map(
      ({ id }): Note => (id === "agy" ? { blocked: "unsupported" } : FREE),
    );
    const s = screen(conns("code", "desktop", "agy"), notes);
    expect(s.button("b-dcall").disabled).toBe(false);
    s.button("b-dcall").onClick?.();
    expect(s.asked).toEqual([
      ["code", "off"],
      ["desktop", "off"],
    ]);
    expect(screen(conns("agy"), notes).button("b-dcall").disabled).toBe(true);
  });

  it("has another store chosen where the settings of the one there are in the way", () => {
    for (const blocked of ["store_settings", "store_settings_last"] as const) {
      const notes = APPS.map(
        ({ id }): Note => (id === "cursor" ? { blocked } : FREE),
      );
      const s = screen(conns(), notes);
      expect(s.ids.filter((id) => id.startsWith("b-st-"))).toEqual([
        "b-st-cursor",
      ]);
      s.button("b-st-cursor").onClick?.();
      expect([s.stores(), s.asked]).toEqual([1, []]);
    }
  });

  it("asks before a switch, and makes it only when the user agrees", () => {
    const plan: Plan = {
      entry: "cpersona",
      starts: "uvx",
      from: "2.6.7",
      to: "2.7.0b1",
      store: "/s.db",
      keeps: [],
      others: [],
    };
    const noted = (more: Partial<Note>) =>
      APPS.map(
        ({ id }): Note =>
          id === "cursor"
            ? { blocked: "other_install", switchBlocked: null, ...more }
            : FREE,
      );
    const s = screen(conns(), noted({}));
    expect(s.ids).toContain("b-sw-cursor");
    expect(s.ids).not.toContain("b-swok-cursor");
    s.button("b-sw-cursor").onClick?.();
    expect(s.asked).toEqual([["cursor", "ask"]]);

    expect(screen(conns(), noted({ plan: "asking" })).ids).not.toContain(
      "b-swok-cursor",
    );
    const shown = screen(conns(), noted({ plan }));
    expect(shown.ids).not.toContain("b-sw-cursor");
    shown.button("b-swno-cursor").onClick?.();
    shown.button("b-swok-cursor").onClick?.();
    expect(shown.asked).toEqual([
      ["cursor", "cancel"],
      ["cursor", "switch"],
    ]);
    // Who stays on another install is said before that, where there is one.
    const OTHERS = "同じ記録先を使用する";
    expect(shown.says).not.toContain(OTHERS);
    // And always that there can be one the app cannot see.
    expect(shown.says).toContain("CPersona+が検出できない接続");
    const others: AppId[] = ["codex"];
    expect(
      screen(conns(), noted({ plan: { ...plan, others } })).says,
    ).toContain(`${OTHERS}Codexの設定`);
    // So it is beside the MCP line.
    const beside = screen(
      conns("cursor"),
      noted({ blocked: null, other: true, plan }),
    );
    beside.button("b-swok-cursor").onClick?.();
    expect(beside.asked).toEqual([["cursor", "switch"]]);
    // While it is made, there is nothing left to agree to.
    const busy = conns();
    busy[3] = { state: "busy", dir: "switch" };
    expect(screen(busy, noted({ plan })).ids).not.toContain("b-swok-cursor");
  });

  it("puts a switched entry back", () => {
    const notes = APPS.map(
      ({ id }): Note =>
        id === "agy" ? { blocked: null, undo: "ready" } : FREE,
    );
    const s = screen(conns("agy"), notes);
    s.button("b-un-agy").onClick?.();
    expect(s.asked).toEqual([["agy", "undo"]]);
  });

  it("shows and hides the approval steps without changing the row", () => {
    const waiting = conns();
    waiting[1] = { state: "pending" };
    const s = screen(waiting);
    expect(s.ids).not.toContain("b-approve");
    s.button("b-help").onClick?.();
    expect(screen(waiting).ids).toContain("b-approve");
    screen(waiting).button("b-help").onClick?.();
    expect(screen(waiting).ids).not.toContain("b-approve");
    expect(s.asked).toEqual([]);
  });

  it("reads the settings for the approval, and says when it is not there yet", async () => {
    const waiting = conns();
    waiting[1] = { state: "pending" };
    const notYet = "CodexのCPersonaのフックが未承認です。";
    const looks: (() => void)[] = [];
    const look = () => new Promise<void>((done) => looks.push(done));
    const shown = () => screen(waiting, undefined, look);
    shown().button("b-help").onClick?.();
    shown().button("b-approve").onClick?.();
    expect(looks).toHaveLength(1);
    // It says nothing before the settings were read.
    expect(shown().text).not.toContain(notYet);
    looks[0]();
    await Promise.resolve();
    expect(shown().text).toContain(notYet);
    // Once the row waits no more, neither the steps nor the note are there.
    waiting[1] = { state: "on" };
    expect(shown().text).not.toContain(notYet);
    waiting[1] = { state: "pending" };
    shown().button("b-help").onClick?.();
    expect(shown().ids).not.toContain("b-approve");
  });

  it("connects nothing to a CPersona that does not start", () => {
    const row = (damaged: boolean) =>
      screen(conns(), undefined, undefined, damaged).button("b-cn-cursor");
    expect([row(false).disabled, row(true).disabled]).toEqual([
      undefined,
      true,
    ]);
  });
});
