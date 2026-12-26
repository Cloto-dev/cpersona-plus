import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { blankPage, Part } from "../testPage";
import { GraphLimit } from "./GraphLimit";

let kept: string | null = null;
let full = false;
beforeEach(() => {
  kept = null;
  full = false;
  const { page, window } = blankPage();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", page);
  vi.stubGlobal("localStorage", {
    getItem: () => kept,
    setItem: (_: string, value: string) => {
      if (full) throw new Error("full");
      kept = value;
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

/** Press the switch `id`; what the box says afterwards. */
async function press(id: string) {
  const place = new Part("DIV", document);
  const root = createRoot(place as unknown as Element);
  await act(async () => root.render(createElement(GraphLimit)));
  const target = place.find((part) => part.id === id);
  await act(async () => {
    for (const hear of place.listeners) hear({ type: "click", target });
  });
  const text = place.textContent;
  await act(async () => root.unmount());
  return text;
}

it("keeps each switch, and leaves the rest of the setting", async () => {
  await press("sw-gprio");
  expect(JSON.parse(kept ?? "")).toEqual({ cap: true, prio: false, n: 1000 });
  await press("sw-gcap");
  expect(JSON.parse(kept ?? "")).toEqual({ cap: false, prio: false, n: 1000 });
});

it("says when a change could not be kept", async () => {
  const FAILED = "設定の変更に失敗しました";
  expect(await press("sw-gcap")).not.toContain(FAILED);
  kept = null;
  full = true;
  // Under the row whose switch it was.
  expect(await press("sw-gcap")).toContain(`表示件数の上限${FAILED}件`);
  expect(await press("sw-gprio")).toMatch(new RegExp(`優先する${FAILED}$`));
});

it("shows the number, which with its order means nothing without a limit", () => {
  const drawn = () => renderToStaticMarkup(createElement(GraphLimit));
  const off = () => drawn().match(/disabled=""/g)?.length ?? 0;
  expect(drawn()).toContain('value="1000"');
  expect(off()).toBe(0);
  kept = '{"cap":false,"n":300}';
  expect(drawn()).toContain('value="300"');
  expect(off()).toBe(2);
});
