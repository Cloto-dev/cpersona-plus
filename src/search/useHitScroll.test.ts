// Where what scrolls stands once results came and a row was picked from the search bar.
import { useEffect } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { drawRow } from "../settings/testRow";
import { useHitScroll } from "./useHitScroll";

afterEach(() => vi.unstubAllGlobals());

it("goes to the picked row, also where it comes with the results of another search", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const pane = { scrollTop: 340 };
  const asked: string[] = [];
  const row = {
    scrollIntoView() {
      pane.scrollTop = 700;
    },
  };
  const list = {
    parentElement: pane,
    querySelector: (what: string) => {
      asked.push(what);
      return row;
    },
  };
  let of: { query?: string; hit: { id: number; n: number } | null };
  of = { hit: null };
  const drawn = await drawRow(() => {
    const box = useHitScroll("rl", of.hit, of.query);
    useEffect(() => box(list as never), [box]);
    return null;
  });
  expect(pane.scrollTop).toBe(340);
  of = { query: "a", hit: { id: 7, n: 1 } };
  await drawn.draw();
  expect([pane.scrollTop, asked]).toEqual([700, ['[data-k="rl-7"]']]);
  await drawn.leave();
});
