import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";
import { change } from "./status";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../platform", () => ({ inApp: true }));

it("connects with connect_app and disconnects with disconnect_app", () => {
  change("cursor", "on");
  change("code", "off");
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["connect_app", { id: "cursor" }],
    ["disconnect_app", { id: "code" }],
  ]);
});
