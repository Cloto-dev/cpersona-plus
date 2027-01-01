import { invoke } from "@tauri-apps/api/core";
import { beforeEach, expect, it, vi } from "vitest";
import { apiGet, asApiError } from "../api";
import { asRemoteError, remotes } from "./api";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const platform = vi.hoisted(() => ({ inApp: true }));
vi.mock("../platform", () => platform);

const ID = "r_7f3a9c2e";
const asked = () => vi.mocked(invoke).mock.calls;

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  platform.inApp = true;
});

// The names of the arguments are what the app reads: another one is as if it was not given.
it("asks for each command with the arguments the app takes", () => {
  remotes.list();
  remotes.probe("https://memory.example");
  remotes.probeAgain(ID);
  remotes.add("https://memory.example", "Home", { kind: "oauth" });
  remotes.signIn(ID, { kind: "token", token: "t" });
  remotes.cancel();
  remotes.check(ID);
  remotes.signOut(ID);
  remotes.remove(ID, false);
  expect(asked()).toEqual([
    ["remotes"],
    ["remote_probe", { url: "https://memory.example" }],
    ["remote_probe", { id: ID }],
    [
      "remote_add",
      {
        url: "https://memory.example",
        label: "Home",
        signIn: { kind: "oauth" },
      },
    ],
    ["remote_sign_in", { id: ID, signIn: { kind: "token", token: "t" } }],
    ["remote_cancel"],
    ["remote_check", { id: ID }],
    ["remote_sign_out", { id: ID }],
    ["remote_remove", { id: ID, anyway: false }],
  ]);
});

it("reads from this computer unless another place is named", () => {
  apiGet("overview");
  apiGet("search", { q: "a" }, { kind: "remote", id: ID });
  apiGet("overview", {}, { kind: "local" });
  expect(asked()).toEqual([
    ["api_get", { route: "overview", query: [] }],
    [
      "api_get",
      {
        route: "search",
        query: [["q", "a"]],
        target: { kind: "remote", id: ID },
      },
    ],
    ["api_get", { route: "overview", query: [], target: { kind: "local" } }],
  ]);
});

it("reads no server in a browser, whose page is of one store", async () => {
  platform.inApp = false;
  const fetched = vi.fn();
  vi.stubGlobal("fetch", fetched);
  const read = apiGet("overview", {}, { kind: "remote", id: ID });
  await expect(read).rejects.toMatchObject({ kind: "unknown_remote" });
  expect(fetched).not.toHaveBeenCalled();
  expect(asked()).toEqual([]);
  vi.unstubAllGlobals();
});

it("gives the app's own errors as they are and any other as one of its kinds", () => {
  const legacy = { kind: "legacy_server", version: null, message: "old" };
  expect(asApiError(legacy)).toBe(legacy);
  const duplicate = { kind: "duplicate", id: ID };
  expect(asRemoteError(duplicate)).toBe(duplicate);
  expect(asRemoteError("no such command")).toEqual({
    kind: "offline",
    message: "no such command",
  });
});
