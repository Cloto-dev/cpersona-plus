import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import { useConnections } from "./status";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []) }));
vi.mock("../platform", () => ({ inApp: true }));

// Nothing is drawn here, so the page React needs is only what it touches of one.
const page = new EventTarget();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("document", page);
  vi.stubGlobal("HTMLIFrameElement", class {});
});

function Screen(props: { shown: boolean; stage: string }) {
  useConnections(props.shown, props.stage);
  return null;
}

it("looks again when the setup, which connects AI apps too, ends behind it", async () => {
  const reads = () => vi.mocked(invoke).mock.calls.length;
  const place = Object.assign(new EventTarget(), {
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    textContent: "",
    ownerDocument: page,
  });
  const root = createRoot(place as unknown as Element);
  const show = (shown: boolean, stage: string) =>
    act(async () => root.render(createElement(Screen, { shown, stage })));
  await show(true, "runs");
  await show(true, "runs");
  expect(reads()).toBe(1);
  await show(true, "done");
  expect(reads()).toBe(2);
  // A screen that is not shown is not looked for.
  await show(false, "done");
  await show(false, "runs");
  expect(reads()).toBe(2);
  await act(async () => root.unmount());
});
