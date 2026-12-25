import { invoke } from "@tauri-apps/api/core";
import {
  createElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SETTINGS_SECTIONS } from "../screens";
import { ask, CommandLine } from "./CommandLine";
import { Settings } from "./Settings";
import type { Look } from "./terminalCommand";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const platform = vi.hoisted(() => ({ inApp: true }));
vi.mock("../platform", () => platform);

// There is no page to draw on here, so the box is called as the function it is: what its
// hooks hold is kept for it from one call to the next, and its effects run when a test
// shows it. Its buttons are pressed by their handlers.
const held = vi.hoisted(() => ({
  cells: [] as unknown[],
  next: 0,
  effects: [] as (() => unknown)[],
}));
vi.mock("react", async (original) => {
  const cell = (first: unknown) => {
    const i = held.next++;
    if (!(i in held.cells)) held.cells[i] = first;
    return i;
  };
  return {
    ...(await original<typeof import("react")>()),
    useState: (first: unknown) => {
      const i = cell(first);
      const set = (to: unknown) => {
        held.cells[i] = typeof to === "function" ? to(held.cells[i]) : to;
      };
      return [held.cells[i], set];
    },
    useRef: (first: unknown) => held.cells[cell({ current: first })],
    useCallback: (made: unknown) => made,
    useEffect: (run: () => unknown) => held.effects.push(run),
  };
});

type Button = ReactElement<{
  id: string;
  disabled?: boolean;
  onClick: () => void;
}>;

function buttons(node: ReactNode): Button[] {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  if (node.type === "button") return [node as Button];
  return buttons(node.props.children);
}

/** The box as it is drawn now. */
function box() {
  held.next = 0;
  held.effects = [];
  const drawn = CommandLine();
  const all = buttons(drawn);
  return {
    html: renderToStaticMarkup(drawn),
    /** Each button's id, with "-" for one that cannot be pressed. */
    ids: all.map(({ props }) => props.id + (props.disabled ? "-" : "")),
    press: (id: string) => {
      const button = all.find(({ props }) => props.id === id);
      if (!button || button.props.disabled) throw new Error(`no button ${id}`);
      button.props.onClick();
    },
  };
}

/** Shows the box, which looks at once; ends when it is taken away. */
function show(): () => void {
  box();
  const ends = held.effects.map((run) => run());
  return () => {
    for (const end of ends) if (typeof end === "function") end();
  };
}

// The real one, as a test puts its own in place.
const later = setTimeout;
/** Ends once what waited for an answer has run. */
const settle = () => new Promise((done) => later(done));

/** What the app is asked, each answered by hand. */
function asked() {
  const calls: {
    said: unknown[];
    answer: (look: Look) => Promise<void>;
    refuse: (look: Look | null) => Promise<void>;
  }[] = [];
  vi.mocked(invoke).mockImplementation(
    (...said) =>
      new Promise((answer, refuse) =>
        calls.push({
          said,
          answer: async (look) => {
            answer(look);
            await settle();
          },
          refuse: async (look) => {
            refuse(look);
            await settle();
          },
        }),
      ),
  );
  return calls;
}

const NOTHING: Look = {
  finds: "nothing",
  at: null,
  by: null,
  added: false,
  place: "~/.local/bin",
  line: null,
  set_up: true,
};
const ANOTHER: Look = {
  ...NOTHING,
  finds: "another",
  at: "~/x/cpersona",
  place: "~/bin",
};
const OURS: Look = {
  ...NOTHING,
  finds: "ours",
  at: "~/.local/bin/cpersona",
  added: true,
  place: null,
};
const FAILED = "変更できませんでした。";

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  platform.inApp = true;
  held.cells = [];
  held.next = 0;
});
afterEach(() => vi.unstubAllGlobals());

it("adds with the command the screen showed, and looks and removes without one", () => {
  ask("look", null);
  ask("add", "~/.local/bin/cpersona");
  ask("add", null);
  ask("remove", "~/.local/bin/cpersona");
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["terminal_command"],
    ["terminal_command_add", { at: "~/.local/bin/cpersona" }],
    ["terminal_command_add", { at: null }],
    ["terminal_command_remove"],
  ]);
});

it("says that it is looking until the app has answered, and offers a browser nothing", () => {
  const drawn = () => renderToStaticMarkup(createElement(CommandLine));
  expect(drawn()).toContain("確認中…");
  expect(drawn()).not.toContain("<button");
  platform.inApp = false;
  expect(drawn()).toBe("");
});

it("is in the general section of the settings, and in no other", () => {
  for (const [section] of SETTINGS_SECTIONS) {
    held.cells = [];
    held.next = 0;
    const html = renderToStaticMarkup(
      createElement(Settings, {
        section,
        shown: true,
        unset: false,
        onStore: () => {},
      }),
    );
    expect(html.includes('id="cmdline"'), section).toBe(section === "general");
  }
});

it("looks when it is shown, and asks nothing in a browser", async () => {
  const calls = asked();
  show();
  expect(calls.map((c) => c.said)).toEqual([["terminal_command"]]);
  await calls[0].answer(NOTHING);
  expect(box().html).toContain(
    "~/.local/binに追加し、ターミナルでcpersonaコマンドを使用できるようにします。",
  );
  expect(box().ids).toEqual(["b-cmd-add"]);

  held.cells = [];
  platform.inApp = false;
  show();
  expect(calls).toHaveLength(1);
});

it("adds from what it shows, and offers no second press until that is done", async () => {
  const calls = asked();
  show();
  await calls[0].answer(ANOTHER);
  box().press("b-cmd-add");
  expect(calls[1].said).toEqual([
    "terminal_command_add",
    { at: "~/x/cpersona" },
  ]);
  expect(box().ids).toEqual(["b-cmd-add-"]);
  await calls[1].answer(OURS);
  expect(box().html).toContain("CPersona+のcpersona(~/.local/bin/cpersona)");
  expect(box().html).not.toContain(FAILED);
  expect(box().ids).toEqual(["b-cmd-remove"]);
});

it("says that a change was refused, and shows what a terminal finds instead", async () => {
  const calls = asked();
  show();
  await calls[0].answer(NOTHING);
  box().press("b-cmd-add");
  await calls[1].refuse(ANOTHER);
  expect(box().html).toContain(FAILED);
  expect(box().html).toContain("cpersonaコマンド(~/x/cpersona)");

  // The next press is from what is shown now, and takes the old failure away.
  box().press("b-cmd-add");
  expect(calls[2].said[1]).toEqual({ at: "~/x/cpersona" });
  expect(box().html).not.toContain(FAILED);

  // Without an answer of what is found, what was shown stays.
  await calls[2].refuse(null);
  expect(box().html).toContain(FAILED);
  expect(box().html).toContain("cpersonaコマンド(~/x/cpersona)");
  expect(box().ids).toEqual(["b-cmd-add"]);
});

it("shows nothing when the app could not look", async () => {
  const calls = asked();
  show();
  await calls[0].refuse(null);
  expect(box().html).toBe("");
});

it("drops an answer that comes after it was taken away", async () => {
  const calls = asked();
  const leave = show();
  leave();
  await calls[0].answer(NOTHING);
  expect(box().html).toContain("確認中…");
});

it("copies the line it shows, and says so for a while", async () => {
  const line = { text: 'export PATH="$PATH:$HOME/x"', file: "~/.zshrc" };
  const copied: string[] = [];
  vi.stubGlobal("navigator", {
    clipboard: { writeText: async (text: string) => copied.push(text) },
  });
  const waits: (() => void)[] = [];
  vi.stubGlobal("setTimeout", (done: () => void) => waits.push(done));
  const calls = asked();
  show();
  await calls[0].answer({ ...NOTHING, place: null, line });
  box().press("b-cmd-copy");
  await settle();
  expect(copied).toEqual([line.text]);
  expect(box().html).toContain("コピー済み");
  waits[0]();
  expect(box().html).not.toContain("コピー済み");
});
