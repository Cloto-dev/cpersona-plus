import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import { type Found, useConnections } from "./status";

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

let found: Found;
function Screen(props: { shown: boolean; stage: string }) {
  found = useConnections(props.shown, props.stage);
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

it("asks again after a look that failed, and shows that it does", async () => {
  vi.mocked(invoke).mockRejectedValueOnce("no");
  const place = Object.assign(new EventTarget(), {
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    textContent: "",
    ownerDocument: page,
  });
  const root = createRoot(place as unknown as Element);
  await act(async () =>
    root.render(createElement(Screen, { shown: true, stage: "done" })),
  );
  if (found.state !== "failed") throw new Error(found.state);
  const { again } = found;
  let answer: (apps: never[]) => void = () => {};
  vi.mocked(invoke).mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  await act(async () => again());
  expect(found.state).toBe("loading");
  await act(async () => answer([]));
  expect(found.state).toBe("ready");
  await act(async () => root.unmount());
});
