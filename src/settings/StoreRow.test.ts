import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { blankPage, Part } from "../testPage";
import { StoreRow } from "./StoreRow";
import { drawRow } from "./testRow";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../platform", () => ({ inApp: true }));
afterEach(() => vi.unstubAllGlobals());

async function shown(answer: () => Promise<unknown>) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { page, window } = blankPage();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", page);
  vi.mocked(invoke).mockImplementation(((command: string) => {
    expect(command).toBe("setup_store");
    return answer();
  }) as typeof invoke);
  const place = new Part("DIV", document);
  const root = createRoot(place as unknown as Element);
  let pressed = 0;
  const onChange = () => pressed++;
  await act(async () => root.render(createElement(StoreRow, { onChange })));
  const target = place.find((part) => part.id === "b-store-change");
  await act(async () => {
    for (const hear of place.listeners) hear({ type: "click", target });
  });
  const text = place.textContent;
  await act(async () => root.unmount());
  return [text, pressed];
}

it("names the store the user chose, and has another one chosen", async () => {
  const store = { home: "/h", path: "/h/.cpersona/memory.db" };
  expect(await shown(async () => store)).toEqual([
    "記録先~/.cpersona/memory.db変更",
    1,
  ]);
  // The choice is there also where the store is not known, and while it is asked for.
  expect(await shown(() => Promise.reject("no"))).toEqual([
    "記録先記録先の取得に失敗しました再読み込み変更",
    1,
  ]);
  expect(await shown(() => new Promise(() => {}))).toEqual(["記録先変更", 1]);
});

it("reads the store again at the press", async () => {
  let answer = (): Promise<unknown> => Promise.reject("no");
  vi.mocked(invoke).mockImplementation(() => answer());
  const row = await drawRow(() => createElement(StoreRow, { onChange() {} }));
  expect(row.ids()).toEqual(["b-store-again", "b-store-change"]);
  let come: (store: object) => void = () => {};
  answer = () =>
    new Promise((yes) => {
      come = yes;
    });
  await row.press("b-store-again", true);
  // Until the answer it says that it asks.
  expect([row.text(), row.ids(), row.warned()]).toEqual([
    "記録先確認中…再読み込み変更",
    ["b-store-again-", "b-store-change"],
    [],
  ]);
  await act(async () => come({ home: "/h", path: "/h/s.db" }));
  expect([row.text(), row.ids()]).toEqual([
    "記録先~/s.db変更",
    ["b-store-change"],
  ]);
  // The keyboard goes to the row, not to the other button: a second press would open it.
  expect(row.focused()).toBe("記録先~/s.db変更");
});
