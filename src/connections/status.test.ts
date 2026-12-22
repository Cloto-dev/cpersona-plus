import { invoke } from "@tauri-apps/api/core";
import { beforeEach, expect, it, vi } from "vitest";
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
  change("code", "on", "other");
  change("codex", "on", null);
  change("code", "off", "other");
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["connect_app", { id: "code", plugin: "other" }],
    ["connect_app", { id: "codex", plugin: null }],
    ["disconnect_app", { id: "code" }],
  ]);
});
