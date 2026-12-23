import { invoke } from "@tauri-apps/api/core";
import { beforeEach, expect, it, vi } from "vitest";
import type { Plan } from "./apps";
import { change } from "./status";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../platform", () => ({ inApp: true }));

beforeEach(() => vi.mocked(invoke).mockReset());

it("connects with connect_app and disconnects with disconnect_app", () => {
  change("cursor", "on");
  change("code", "off");
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["connect_app", { id: "cursor" }],
    ["disconnect_app", { id: "code" }],
  ]);
});

it("tells connecting the plugin that the row showed", () => {
  change("code", "on", { plugin: "other" });
  change("codex", "on", { plugin: null });
  change("code", "off", { plugin: "other" });
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["connect_app", { id: "code", plugin: "other" }],
    ["connect_app", { id: "codex", plugin: null }],
    ["disconnect_app", { id: "code" }],
  ]);
});

it("sends the plan the user agreed to with a switch alone", () => {
  const plan = { entry: "memory", from: "2.6.7" } as Plan;
  change("cursor", "switch", { plan });
  change("code", "undo", { plan });
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["switch_app", { id: "cursor", plan }],
    ["undo_switch", { id: "code" }],
  ]);
});
