import { invoke } from "@tauri-apps/api/core";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reload } from "../lang";
import { drawRow } from "../settings/testRow";
import { useWriting } from "./useWriting";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
beforeEach(() => vi.mocked(invoke).mockReset());
const windows: (() => Promise<void>)[] = [];
/** The windows that were drawn go. */
async function leave() {
  for (const go of windows.splice(0)) await go();
}
afterEach(async () => {
  await leave();
  vi.unstubAllGlobals();
});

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
  windows.push(row.leave);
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
    store: "/a.db",
    of: { text: " a\n", agent: "codex", lock: true },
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

it("asks once for two presses, and leaves what is being saved as it is", async () => {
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
  await act(async () => w.now().write({ text: "ab", agent: "codex" }));
  expect(w.now().draft).toEqual({ text: "a", agent: "claude", lock: false });
  await act(async () => answer(SAVED));
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(w.now().busy).toBe(false);
  expect(w.now().draft.text).toBe("");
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
  // It can have been unlocked, so the list is read again after a failure too.
  expect(written).toHaveBeenCalledTimes(2);
  expect(w.now().draft.text).toBe("");
  // It can be tried again. What was written is there to be written on after that, and there
  // is nothing more to take back.
  await act(async () => w.now().undo());
  expect(w.now().said).toBeNull();
  expect(w.now().draft).toEqual({ text: "a", agent: "codex", lock: false });
  expect(written).toHaveBeenCalledTimes(3);
  await act(async () => w.now().undo());
  expect(invoke).toHaveBeenCalledTimes(3);
});

it("takes a memory back from the store it was saved in, and leaves what was begun since", async () => {
  let store = "/a.db";
  const w = await drawn(() => useWriting(store, ["claude"], written));
  await act(async () => w.now().write({ text: "a" }));
  vi.mocked(invoke).mockResolvedValue(SAVED);
  await act(async () => w.now().save());
  store = "/b.db";
  await w.draw();
  let gone = (_: unknown) => {};
  vi.mocked(invoke).mockReturnValueOnce(
    new Promise((r) => {
      gone = r;
    }),
  );
  await act(async () => void w.now().undo());
  expect(invoke).toHaveBeenLastCalledWith(
    "memory_take_back",
    expect.objectContaining({ store: "/a.db" }),
  );
  await act(async () => gone(null));
  await act(async () => w.now().write({ text: "next" }));
  await act(async () => w.now().undo());
  expect(w.now().draft.text).toBe("next");
});

it("keeps a text whose end was not saved", async () => {
  const w = await writing();
  await act(async () => w.now().write({ text: "long" }));
  vi.mocked(invoke).mockResolvedValue({ ...SAVED, shortened: true });
  await act(async () => w.now().save());
  expect(w.now().said).toMatchObject({ is: "saved", shortened: true });
  expect(w.now().draft.text).toBe("long");
});

it("has what was being written after the window was loaded again, once", async () => {
  const kept = new Map<string, string>();
  const sessionStorage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  };
  const next = async () => {
    await leave();
    vi.stubGlobal("sessionStorage", sessionStorage);
    return writing();
  };
  const again = () => {
    Object.assign(window, { location: { reload() {} } });
    reload();
  };
  const first = await next();
  again();
  expect(kept.has("cpp-draft")).toBe(false);
  await act(async () => first.now().write({ text: "a", agent: "codex" }));
  // It is not kept until then.
  expect(kept.has("cpp-draft")).toBe(false);
  again();
  expect((await next()).now().draft).toMatchObject({
    text: "a",
    agent: "codex",
  });
  expect((await next()).now().draft.text).toBe("");
});
