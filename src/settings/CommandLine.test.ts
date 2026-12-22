import { invoke } from "@tauri-apps/api/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { ask, CommandLine } from "./CommandLine";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const platform = vi.hoisted(() => ({ inApp: true }));
vi.mock("../platform", () => platform);

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  platform.inApp = true;
});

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
  expect(drawn()).toContain("確認しています…");
  expect(drawn()).not.toContain("<button");
  platform.inApp = false;
  expect(drawn()).toBe("");
});
