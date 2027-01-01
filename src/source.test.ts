import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("./api", () => ({ apiGet: vi.fn() }));

const REMOTE = { kind: "remote", id: "r_7f3a9c2e" } as const;
const LOCAL = { kind: "local" } as const;
const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.resetModules();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

it("is this computer until a server is chosen, and is kept", async () => {
  const first = await import("./source");
  expect(first.sourceNow()).toEqual(LOCAL);
  first.pickSource(REMOTE);
  expect(first.sourceNow()).toEqual(REMOTE);
  vi.resetModules();
  const next = await import("./source");
  expect(next.sourceNow()).toEqual(REMOTE);
});

it("takes nothing that is kept for a server but its id", async () => {
  const { readSource } = await import("./source");
  for (const text of [
    null,
    "not JSON",
    "{}",
    '{"kind":"remote"}',
    '{"kind":"remote","id":"https://memory.example"}',
    '{"kind":"remote","id":"r_7F3A9C2E"}',
  ])
    expect(readSource(text), String(text)).toEqual(LOCAL);
  expect(readSource('{"kind":"remote","id":"r_7f3a9c2e","token":"x"}')).toEqual(
    REMOTE,
  );
});

it("reads from the one that is chosen, unless another is named", async () => {
  const { apiGet } = await import("./api");
  const { pickSource, readShown } = await import("./source");
  readShown("overview");
  pickSource(REMOTE);
  readShown("graph", { limit: "9" });
  readShown("state", {}, LOCAL);
  expect(vi.mocked(apiGet).mock.calls).toEqual([
    ["overview", undefined, LOCAL],
    ["graph", { limit: "9" }, REMOTE],
    ["state", {}, LOCAL],
  ]);
});
