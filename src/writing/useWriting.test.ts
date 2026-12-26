import { invoke } from "@tauri-apps/api/core";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { drawRow } from "../settings/testRow";
import { useLock, useWriting } from "./useWriting";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
beforeEach(() => vi.mocked(invoke).mockReset());
afterEach(() => vi.unstubAllGlobals());

const written = vi.fn();
const SAVED = { is: "saved", id: 7, locked: false, shortened: false };

/** What `use` gives as it is drawn; `now` is the last of it. */
async function drawn<T>(use: () => T) {
  written.mockReset();
  let last: T;
  const row = await drawRow(() => {
    last = use();
    return null;
  });
  return { now: () => last, draw: row.draw };
}

const writing = (agents = ["claude", "codex"]) =>
  drawn(() => useWriting("/a.db", agents, written));

it("saves what was written, and begins anew with the same agent", async () => {
  const w = await writing();
  expect(w.now().draft).toEqual({ text: "", agent: "claude", lock: false });
  await act(async () => w.now().write({ agent: "codex" }));
  await act(async () => w.now().write({ text: " a\n", lock: true }));
  vi.mocked(invoke).mockResolvedValue({ ...SAVED, locked: true });
  await act(async () => w.now().save());
  expect(vi.mocked(invoke).mock.calls).toEqual([
    [
      "memory_make",
      { store: "/a.db", agent: "codex", text: " a\n", lock: true },
    ],
  ]);
  expect(w.now().said).toEqual({
    ...SAVED,
    locked: true,
    agent: "codex",
    unlocked: false,
  });
  expect(w.now().draft).toEqual({ text: "", agent: "codex", lock: false });
  expect(written).toHaveBeenCalledTimes(1);
});

it("says that the lock that was asked for is not there", async () => {
  const w = await writing();
  await act(async () => w.now().write({ text: "a", lock: true }));
  vi.mocked(invoke).mockResolvedValue(SAVED);
  await act(async () => w.now().save());
  expect(w.now().said).toMatchObject({ is: "saved", unlocked: true });
});

it("asks for nothing without a text or an agent", async () => {
  const w = await writing();
  await act(async () => w.now().write({ text: " \n" }));
  await act(async () => w.now().save());
  const none = await writing([]);
  await act(async () => none.now().write({ text: "a" }));
  await act(async () => none.now().save());
  expect(invoke).not.toHaveBeenCalled();
});

it("asks once for two presses, and keeps what is written meanwhile", async () => {
  const w = await writing();
  await act(async () => w.now().write({ text: "a" }));
  let answer = (_: unknown) => {};
  vi.mocked(invoke).mockReturnValue(
    new Promise((r) => {
      answer = r;
    }),
  );
  await act(async () => {
    w.now().save();
    w.now().save();
  });
  expect(w.now().busy).toBe(true);
  await act(async () => w.now().write({ text: "ab" }));
  await act(async () => answer(SAVED));
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(w.now().busy).toBe(false);
  expect(w.now().draft.text).toBe("ab");
});

it("keeps the draft where nothing was saved, and says why until it is changed", async () => {
  const w = await writing();
  await act(async () => w.now().write({ text: "a" }));
  vi.mocked(invoke).mockResolvedValueOnce({ is: "same", id: 3 });
  await act(async () => w.now().save());
  expect(w.now().said).toEqual({ is: "same", id: 3 });
  vi.mocked(invoke).mockRejectedValueOnce({ kind: "old" });
  await act(async () => w.now().save());
  const failed = { is: "failed" };
  expect(w.now().said).toEqual({ ...failed, why: { kind: "old" } });
  vi.mocked(invoke).mockRejectedValueOnce("gone");
  await act(async () => w.now().save());
  const why = { kind: "unreachable", message: "gone" };
  expect(w.now().said).toEqual({ ...failed, why });
  expect(w.now().draft.text).toBe("a");
  expect(written).not.toHaveBeenCalled();
  await act(async () => w.now().write({ text: "b" }));
  expect(w.now().said).toBeNull();
});

it("takes back the memory it saved, from the agent it was saved for", async () => {
  const w = await writing();
  await act(async () => w.now().write({ text: "a", agent: "codex" }));
  vi.mocked(invoke).mockResolvedValueOnce(SAVED);
  await act(async () => w.now().save());
  vi.mocked(invoke).mockRejectedValueOnce({ kind: "refused", message: "no" });
  await act(async () => w.now().undo());
  expect(vi.mocked(invoke)).toHaveBeenLastCalledWith("memory_take_back", {
    store: "/a.db",
    agent: "codex",
    id: 7,
  });
  expect(w.now().said).toMatchObject({
    is: "saved",
    notUndone: { kind: "refused", message: "no" },
  });
  expect(written).toHaveBeenCalledTimes(1);
  // It can be tried again, and there is nothing to take back after that.
  await act(async () => w.now().undo());
  expect(w.now().said).toBeNull();
  expect(written).toHaveBeenCalledTimes(2);
  await act(async () => w.now().undo());
  expect(invoke).toHaveBeenCalledTimes(3);
});

it("turns a lock over, and goes by the memory once it is read again", async () => {
  const of = { store: "/a.db", agent: "codex", id: 7, locked: false };
  const l = await drawn(() => useLock({ ...of }, written));
  await act(async () => l.now().turn());
  expect(invoke).toHaveBeenLastCalledWith("memory_lock", {
    store: "/a.db",
    agent: "codex",
    id: 7,
    locked: true,
  });
  expect(l.now().locked).toBe(true);
  expect(written).toHaveBeenCalledTimes(1);

  vi.mocked(invoke).mockRejectedValueOnce({ kind: "old" });
  await act(async () => l.now().turn());
  expect(invoke).toHaveBeenLastCalledWith(
    "memory_lock",
    expect.objectContaining({ locked: false }),
  );
  expect([l.now().locked, l.now().failed]).toEqual([true, { kind: "old" }]);

  // Read again as locked, and later as unlocked by an AI app.
  of.locked = true;
  await l.draw();
  expect([l.now().locked, l.now().failed]).toEqual([true, null]);
  of.locked = false;
  await l.draw();
  expect(l.now().locked).toBe(false);
  // Another memory has a lock of its own.
  await act(async () => l.now().turn());
  of.id = 8;
  await l.draw();
  expect(l.now().locked).toBe(false);
});
