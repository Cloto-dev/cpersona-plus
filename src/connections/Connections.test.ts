import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { APPS, type AppId, type Conn, type Note, type Way } from "./apps";
import { Connections } from "./Connections";
import type { Found } from "./status";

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

/** The screen's buttons in these states, and what pressing them asked for. */
function screen(
  conns: Conn[],
  notes: Note[] = APPS.map(() => FREE),
  look = async () => {},
) {
  const asked: [AppId, Way][] = [];
  const found: Found = {
    state: "ready",
    conns,
    notes,
    set: (id, dir) => asked.push([id, dir]),
    look,
  };
  const drawn = Connections({ found, filter: "all" });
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
    const notYet = "Codexのフックは未承認です。";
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
});
