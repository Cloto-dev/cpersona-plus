import { invoke } from "@tauri-apps/api/core";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { About } from "./About";
import { drawRow } from "./testRow";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "0.1.0" }));
const platform = vi.hoisted(() => ({ inApp: true }));
vi.mock("../platform", () => platform);
afterEach(() => vi.unstubAllGlobals());

const APP = "CPersona+バージョン0.1.0";
const REST =
  "ライセンスAGPL-3.0-onlyソースコードgithub.com/Cloto-dev/cpersona-plus";

it("tells the version of the CPersona the app set up, and has no row where none is known", async () => {
  const said = async (answer: () => Promise<unknown>) => {
    vi.mocked(invoke).mockImplementation(answer);
    const row = await drawRow(() => createElement(About));
    const text = row.text();
    await row.leave();
    return text;
  };
  const is = (state: object) => async () => ({ state, cpersona: "9.9.9" });
  expect(await said(is({ state: "ready", version: "2.7.0b1" }))).toBe(
    `${APP}CPersona2.7.0b1${REST}`,
  );
  // Another one than this app brings.
  expect(await said(is({ state: "other_version", installed: "2.6.1" }))).toBe(
    `${APP}CPersona2.6.1${REST}`,
  );
  for (const unknown of [
    is({ state: "not_set_up" }),
    is({ state: "damaged", reason: "incomplete" }),
    () => Promise.reject("no"),
  ])
    expect(await said(unknown)).toBe(`${APP}${REST}`);
  expect(vi.mocked(invoke).mock.lastCall).toEqual(["provision_state"]);
});

it("asks for neither version in a browser", async () => {
  platform.inApp = false;
  vi.mocked(invoke).mockReset();
  const row = await drawRow(() => createElement(About));
  expect(row.text()).toBe(`CPersona+${REST}`);
  expect(invoke).not.toHaveBeenCalled();
});
