import { invoke } from "@tauri-apps/api/core";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { drawRow } from "../settings/testRow";
import { type Lockable, useLock } from "./useLock";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
beforeEach(() => vi.mocked(invoke).mockReset());
afterEach(() => vi.unstubAllGlobals());

const read = (id: number, locked = false): Lockable => ({
  id,
  agent_id: "codex",
  locked,
});

/** Several that each show the lock of what `of` gives them; `now` is how they are. */
async function drawn(
  of: { store: string | null; memory: Lockable }[],
): Promise<{ now: ReturnType<typeof useLock>[]; draw: () => Promise<void> }> {
  const now: ReturnType<typeof useLock>[] = [];
  const row = await drawRow(() => {
    of.forEach((o, i) => {
      now[i] = useLock(o.store, o.memory);
    });
    return null;
  });
  return { now, draw: row.draw };
}

it("turns a lock over wherever the memory is shown, and no other one", async () => {
  const { now } = await drawn([
    { store: "/a.db", memory: read(7) },
    { store: "/a.db", memory: read(7) },
    { store: "/a.db", memory: read(8) },
    { store: "/b.db", memory: read(7) },
  ]);
  await act(async () => now[0].turn());
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["memory_lock", { store: "/a.db", agent: "codex", id: 7, locked: true }],
  ]);
  expect(now.map((l) => l.locked)).toEqual([true, true, false, false]);
  await act(async () => now[1].turn());
  expect(invoke).toHaveBeenLastCalledWith(
    "memory_lock",
    expect.objectContaining({ locked: false }),
  );
  expect(now.map((l) => l.locked)).toEqual([false, false, false, false]);
});

it("goes by the memory once it is read again", async () => {
  const of = [{ store: "/a.db", memory: read(7) }];
  const { now, draw } = await drawn(of);
  await act(async () => now[0].turn());
  await draw();
  expect(now[0].locked).toBe(true);
  // An AI app unlocked it since.
  of[0].memory = read(7);
  await draw();
  expect(now[0].locked).toBe(false);
});

it("says what could not be done, until it is tried again or the memory is another", async () => {
  const of = [{ store: "/a.db", memory: read(7, true) }];
  const { now, draw } = await drawn(of);
  vi.mocked(invoke).mockRejectedValueOnce({ kind: "old" });
  await act(async () => now[0].turn());
  expect(now[0].locked).toBe(true);
  expect(now[0].failed).toMatchObject({ to: false, why: { kind: "old" } });
  await act(async () => now[0].turn());
  expect([now[0].locked, now[0].failed]).toEqual([false, null]);
  vi.mocked(invoke).mockRejectedValueOnce("gone");
  await act(async () => now[0].turn());
  expect(now[0].failed).toMatchObject({ to: true });
  of[0].memory = read(8);
  await draw();
  expect(now[0].failed).toBeNull();
});

it("asks once for two presses, and for nothing where nothing can be written", async () => {
  const { now } = await drawn([
    { store: "/a.db", memory: read(7) },
    { store: null, memory: read(7) },
  ]);
  await act(async () => now[1].turn());
  expect(invoke).not.toHaveBeenCalled();
  await act(async () => {
    now[0].turn();
    now[0].turn();
  });
  expect(invoke).toHaveBeenCalledTimes(1);
});
