import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { apiGet } from "../api";
import { blankPage, Part } from "../testPage";
import { type Read, useRead } from "./useRead";

vi.mock("../platform", () => ({ inApp: true }));
vi.mock("../api", async (real) => ({
  ...(await real<typeof import("../api")>()),
  apiGet: vi.fn(),
}));
afterEach(() => vi.unstubAllGlobals());

let read: Read<string> | undefined;
function Reader({ id }: { id: string }) {
  read = useRead<string>("memory", { id }).read;
  return null;
}

it("shows the answer to what is asked now, whichever comes last", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { page, window } = blankPage();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", page);
  const answer: Record<string, (data: string) => void> = {};
  vi.mocked(apiGet).mockImplementation(
    ((_: string, q: Record<string, string>) =>
      new Promise((yes) => {
        answer[q.id] = yes;
      })) as never,
  );
  const root = createRoot(new Part("DIV", page) as never);
  const show = (id: string) =>
    act(async () => root.render(createElement(Reader, { id })));
  await show("1");
  await show("2");
  await act(async () => answer[1]("一"));
  expect(read).toEqual({ state: "loading" });
  await act(async () => answer[2]("二"));
  expect(read).toEqual({ state: "ready", data: "二" });
  await act(async () => root.unmount());
});
