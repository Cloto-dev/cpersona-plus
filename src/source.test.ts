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

it("tells a lock that was turned while the memory was being read from what was read", async () => {
  const { apiGet } = await import("./api");
  const { readShown } = await import("./source");
  const { turned, turnOf } = await import("./writing/turns");
  let come = (_: unknown) => {};
  const asked = new Promise((go) => {
    come = go;
  });
  vi.mocked(apiGet).mockReturnValueOnce(asked);
  const reading = readShown<{ rows: { id: number }[] }>("memories");
  turned("/a.db", 1, true);
  come({ rows: [{ id: 1 }, { id: 2 }] });
  const { rows } = await reading;
  expect(turnOf("/a.db", rows[0])?.locked).toBe(true);
  expect(turnOf("/a.db", rows[1])).toBeUndefined();
  // What is read after it tells the lock itself.
  vi.mocked(apiGet).mockResolvedValueOnce({ rows: [{ id: 1 }] });
  const later = await readShown<{ rows: { id: number }[] }>("memories");
  expect(turnOf("/a.db", later.rows[0])).toBeUndefined();
});
