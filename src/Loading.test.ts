import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const motion = vi.hoisted(() => {
  const motion = { matches: false };
  vi.stubGlobal("matchMedia", () => motion);
  return motion;
});

import { Loading, Seen } from "./Loading";
import type { Ledger } from "./setup/ledger";
import { blankPage, Part } from "./testPage";

// The ledger's own drawing is not looked at, only which ledger each screen shows.
const drawn: Ledger[] = [];
vi.mock("./setup/Loader", () => ({
  Leaves: ({ ledger }: { ledger: Ledger }) => {
    drawn.push(ledger);
    return null;
  },
}));

beforeEach(() => {
  vi.useFakeTimers();
  drawn.length = 0;
  const { page, window } = blankPage();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", page);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.stubGlobal("matchMedia", () => motion);
});

/** Screens of the app: `show` draws one that waits, or null for one that has its data. */
function app() {
  const place = new Part("DIV", document);
  const root = createRoot(place as unknown as Element);
  const show = async (title: string | null, seen = true) => {
    const screen = title && {
      key: title,
      title,
      what: `${title}を読み込み中…`,
    };
    await act(async () =>
      root.render(
        createElement(
          Seen,
          { value: seen },
          screen && createElement(Loading, screen),
        ),
      ),
    );
    return place.textContent;
  };
  const after = async (ms: number) => {
    await act(async () => vi.advanceTimersByTime(ms));
    return place.textContent;
  };
  return { show, after, end: () => act(async () => root.unmount()) };
}

it("tells what is read once that takes longer than a moment", async () => {
  const { show, after, end } = app();
  expect(await show("記憶")).toBe("");
  expect(await after(399)).toBe("");
  expect(await after(1)).toBe("記憶記憶を読み込み中…");
  await end();
});

it("goes on where the screen before it was, and begins anew after a wait", async () => {
  const { show, after, end } = app();
  await show("概要");
  // A second read of the same wait, before and after the first was told of.
  await after(300);
  expect(await show("グラフ")).toBe("");
  expect(await after(100)).toBe("グラフグラフを読み込み中…");
  expect(await show("記憶")).toBe("記憶記憶を読み込み中…");
  expect(new Set(drawn).size).toBe(1);
  await show(null);
  expect(await show("記憶")).toBe("");
  await after(400);
  expect(new Set(drawn).size).toBe(2);
  await end();
});

it("is not drawn while it is not seen", async () => {
  const { show, after, end } = app();
  await show("接続", false);
  expect(await after(9000)).toBe("");
  expect(drawn).toEqual([]);
  expect(await show("接続")).toBe("接続接続を読み込み中…");
  await end();
});

it("has a still ledger with something in it where motion is reduced", async () => {
  motion.matches = true;
  const { show, after, end } = app();
  await show("記憶");
  await after(400);
  expect([drawn[0].drawn > 9, drawn[0].still(0, true)]).toEqual([true, true]);
  await end();
  motion.matches = false;
});
