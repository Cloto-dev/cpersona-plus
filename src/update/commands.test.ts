// The page's names for the app's own update are the ones the app's process has.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { expect, it, vi } from "vitest";
import lib from "../../src-tauri/src/lib.rs?raw";
import tray from "../../src-tauri/src/tray.rs?raw";
import own from "../../src-tauri/src/update.rs?raw";
import { commands, tellDraft, tellSetup } from "./commands";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

it("asks with commands that are there, and says what each needs", async () => {
  const { state, auto, check, press, after } = commands;
  await Promise.all([state(), auto(false), check(), press(), after()]);
  await tellDraft(true);
  await tellSetup(true);
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["update_state"],
    ["update_auto", { on: false }],
    ["update_check"],
    ["update_press"],
    ["update_after"],
    ["update_draft", { held: true }],
    ["update_setup", { held: true }],
  ]);
  for (const [name, given] of vi.mocked(invoke).mock.calls) {
    expect(lib).toContain(`            update::${name},\n`);
    const [arg] = Object.keys(given ?? {});
    expect(own).toContain(
      `pub async fn ${name}(app: AppHandle${arg ? `, ${arg}: bool` : ""})`,
    );
  }
});

it("hears the events the app's process sends, and what they carry", async () => {
  const tell = vi.fn();
  await Promise.all([commands.onState(tell), commands.onMenu(tell)]);
  const [state, menu] = vi.mocked(listen).mock.calls;
  expect(own).toContain(`const EVENT: &str = "${state[0]}";`);
  expect(tray).toContain(`const UPDATE: &str = "${menu[0]}";`);
  state[1]({ payload: "how it stands" } as never);
  expect(tell).toHaveBeenLastCalledWith("how it stands");
});

it("does not fail where what the page holds cannot be told of", async () => {
  for (const tell of [tellDraft, tellSetup]) {
    vi.mocked(invoke).mockRejectedValueOnce("no");
    await expect(tell(false)).resolves.toBeUndefined();
  }
});
