import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";
import type { Plan } from "./apps";
import { change } from "./status";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../platform", () => ({ inApp: true }));

it("connects with connect_app and disconnects with disconnect_app", () => {
  vi.mocked(invoke).mockClear();
  change("cursor", "on");
  change("code", "off");
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["connect_app", { id: "cursor" }],
    ["disconnect_app", { id: "code" }],
  ]);
});

it("sends the plan the user agreed to with a switch alone", () => {
  vi.mocked(invoke).mockClear();
  const plan = { entry: "memory", from: "2.6.7" } as Plan;
  change("cursor", "switch", plan);
  change("code", "undo");
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["switch_app", { id: "cursor", plan }],
    ["undo_switch", { id: "code" }],
  ]);
});
