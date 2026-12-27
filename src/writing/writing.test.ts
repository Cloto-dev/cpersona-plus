// The memory list with the field a memory is written in, and the locks on its rows.
import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiGet, type MemoryRow } from "../api";
import { List } from "../memory/List";
import { MemoryPage } from "../memoryPage/MemoryPage";
import type { ListSearch } from "../search/useSearch";
import { blankPage, Part } from "../testPage";
import { W } from "../words";
import { WriterProvider } from "./Writer";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../agentMark", () => ({ AgentMark: () => null }));
vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  apiGet: vi.fn(),
}));

const WORDS = W.writing;
const row = (id: number, locked = false): MemoryRow => ({
  id,
  agent_id: "codex",
  project_id: "",
  channel: "",
  timestamp: "2026-12-25T03:00:00Z",
  snippet: `text ${id}`,
  recall_count: 0,
  locked,
});
/** The memories of the store, the newest first; null when it cannot be read. */
let kept: MemoryRow[] | null;
let end = async () => {};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { page, window } = blankPage();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", page);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  Object.assign(Part.prototype, {
    value: "",
    setSelectionRange() {},
    querySelector: () => null,
  });
  kept = [row(2, true), row(1)];
  vi.mocked(apiGet).mockImplementation((async (
    route: string,
    q: Record<string, string>,
  ) => {
    if (route === "memory")
      return { ...row(+q.id), content: "all of it", last_recalled_at: null };
    if (route === "episode")
      return { ...row(+q.id), summary: "", keywords: "" };
    if (route === "graph") return { links: [], has_vector: true };
    if (!kept) throw { kind: "unreachable", message: "" };
    const rows = kept.slice(+q.offset, +q.offset + +q.limit);
    return { total: kept.length, rows };
  }) as never);
  vi.mocked(invoke).mockReset();
});
afterEach(async () => {
  await end();
  for (const own of ["value", "setSelectionRange", "querySelector"])
    Reflect.deleteProperty(Part.prototype, own);
  vi.unstubAllGlobals();
});

interface Around {
  store: string | null;
  search?: ListSearch<MemoryRow> | null;
  /** Another screen is open. */
  away?: boolean;
  /** What is open as a page over the list, under the number 1. */
  page?: "memory" | "episode";
}
async function drawn(first: Partial<Around> = {}) {
  const place = new Part("DIV", document);
  const root = createRoot(place as never);
  const opened = vi.fn();
  const onWritten = vi.fn();
  let now: Around = { store: "/a.db", ...first };
  const draw = (to: Partial<Around> = {}) => {
    now = { ...now, ...to };
    const { store, search, away, page } = now;
    const list = away
      ? null
      : createElement(List, { search, onOpen: opened as never });
    const does = { onPrevious() {}, onLeave() {}, onOpen() {}, onGraph() {} };
    const over =
      page &&
      createElement(MemoryPage, {
        kind: page,
        id: 1,
        depth: 0,
        screen: "",
        ...does,
      });
    const agents = ["claude", "codex"];
    return act(async () =>
      root.render(
        createElement(WriterProvider, {
          store,
          agents,
          onWritten,
          // biome-ignore lint/correctness/noChildrenProp: the props need it
          children: [list, over],
        }),
      ),
    );
  };
  await draw();
  end = async () => {
    end = async () => {};
    await act(async () => root.unmount());
  };
  const at = (id: string) => place.find((p) => p.id === id);
  /** What React was given for it. */
  const given = (id: string) => {
    const part = at(id);
    const key = Object.keys(part ?? {}).find((k) =>
      k.startsWith("__reactProps$"),
    );
    if (!part || !key) throw new Error(`no ${id}`);
    return (part as unknown as Record<string, Record<string, unknown>>)[key];
  };
  const tell = (id: string, name: string, event: object = {}) =>
    act(async () => (given(id)[name] as (e: object) => void)(event));
  return {
    text: () => place.textContent,
    at,
    given,
    opened,
    onWritten,
    press: (id: string) =>
      act(async () => {
        const target = at(id);
        if (!target) throw new Error(`no ${id}`);
        target.focus();
        for (const hear of place.listeners) hear({ type: "click", target });
      }),
    type: (text: string) =>
      tell("wr-text", "onChange", { target: { value: text } }),
    key: async (key: string, more: object = {}) => {
      const preventDefault = vi.fn();
      const nativeEvent = { isComposing: false, ...more };
      const e = { key, nativeEvent, preventDefault, stopPropagation() {} };
      await tell("wr-text", "onKeyDown", { ...e, ...more });
      return preventDefault.mock.calls.length > 0;
    },
    lock: (on: boolean) =>
      tell("wr-lock", "onChange", { target: { checked: on } }),
    draw,
    /** The id of what has the keyboard. */
    focused: () => {
      const { activeElement: on } = document as unknown as {
        activeElement?: Part;
      };
      return on?.isConnected ? on.id : null;
    },
  };
}

/** Has the store take a memory as it is asked to. */
const takes = (locked = false) =>
  vi.mocked(invoke).mockImplementation((async (name: string) => {
    if (name === "memory_make") {
      kept = kept && [row(3, locked), ...kept];
      return { is: "saved", id: 3, locked, shortened: false };
    }
    if (name === "memory_take_back") kept = kept?.slice(1) ?? null;
  }) as never);

it("writes a memory from the line over the list, and lists it first", async () => {
  const s = await drawn();
  expect(s.at("wr-text")).toBeUndefined();
  await s.press("b-wr-open");
  expect(s.focused()).toBe("wr-text");
  expect(s.given("b-wr-save").disabled).toBe(true);
  await s.type("new");
  await s.lock(true);
  takes(true);
  await s.press("b-wr-save");
  expect(vi.mocked(invoke).mock.calls).toEqual([
    [
      "memory_make",
      { store: "/a.db", agent: "claude", text: "new", lock: true },
    ],
  ]);
  expect(s.onWritten).toHaveBeenCalledTimes(1);
  // One line again, which has the keyboard, and the memory under it says that it is saved.
  expect(s.focused()).toBe("b-wr-open");
  expect(s.text()).toMatch(
    new RegExp(
      `${WORDS.placeholder}text 3.*${WORDS.saved}${WORDS.undo}text 2.*text 1`,
    ),
  );
  expect(s.text().split(WORDS.saved)).toHaveLength(2);
  await s.press("b-wr-undo");
  expect(s.text()).not.toMatch(/text 3|保存/);
  expect(s.text()).toMatch(/text 2.*text 1/);
  expect(s.onWritten).toHaveBeenCalledTimes(2);
});

it("says that it is saved also where the list cannot be read again", async () => {
  const s = await drawn();
  await s.press("b-wr-open");
  await s.type("new");
  takes();
  kept = null;
  await s.press("b-wr-save");
  expect(s.text()).toMatch(new RegExp(`${WORDS.saved}${WORDS.undo}text 2`));
});

it("keeps what was written when it is closed, and when another screen is opened", async () => {
  const s = await drawn();
  await s.press("b-wr-open");
  await s.type(" kept ");
  expect(await s.key("Escape", { isComposing: true })).toBe(false);
  expect(s.at("wr-text")).toBeDefined();
  expect(await s.key("Escape")).toBe(true);
  expect(s.at("wr-text")).toBeUndefined();
  expect([s.focused(), s.at("b-wr-open")?.textContent]).toEqual([
    "b-wr-open",
    "kept",
  ]);
  await s.draw({ away: true });
  await s.draw({ away: false });
  await s.press("b-wr-open");
  expect(s.given("wr-text").value).toBe(" kept ");
  expect(invoke).not.toHaveBeenCalled();
});

it("saves by the keyboard, with the key that goes with the return key alone", async () => {
  const s = await drawn();
  await s.press("b-wr-open");
  await s.type("new");
  takes();
  expect(await s.key("Enter")).toBe(false);
  expect(invoke).not.toHaveBeenCalled();
  expect(await s.key("Enter", { ctrlKey: true })).toBe(true);
  expect(invoke).toHaveBeenCalledTimes(1);
});

it("stays open with the reason where nothing was saved, until it is closed", async () => {
  const s = await drawn();
  await s.press("b-wr-open");
  await s.type("new");
  vi.mocked(invoke).mockRejectedValueOnce({ kind: "old" });
  await s.press("b-wr-save");
  expect(s.given("wr-text").value).toBe("new");
  expect(s.text()).toContain(WORDS.failed.save + WORDS.old);
  vi.mocked(invoke).mockResolvedValueOnce({ is: "same", id: 1 });
  await s.press("b-wr-save");
  expect(s.text()).toContain(WORDS.same + WORDS.openSame);
  expect(s.text()).not.toContain(WORDS.failed.save);
  await s.press("b-wr-same");
  expect(s.opened.mock.calls[0][0]).toBe(1);
  await s.press("b-wr-leave");
  await s.press("b-wr-open");
  expect(s.text()).not.toContain(WORDS.same);
});

it("does not say again that a memory was saved once the list was left", async () => {
  const s = await drawn();
  await s.press("b-wr-open");
  await s.type("new");
  takes();
  await s.press("b-wr-save");
  await s.draw({ away: true });
  await s.draw({ away: false });
  expect(s.text()).toContain("text 3");
  expect(s.text()).not.toContain(WORDS.saved);
});

it("turns the lock of a row, or says under it why not", async () => {
  const s = await drawn();
  const says = () =>
    ["b-lock-1", "b-lock-2"].map((id) => s.given(id)["aria-label"]);
  expect(says()).toEqual([WORDS.lock, WORDS.unlock]);
  await s.press("b-lock-1");
  expect(says()).toEqual([WORDS.unlock, WORDS.unlock]);
  // The list is not read again for it, and the row is not opened.
  expect(apiGet).toHaveBeenCalledTimes(1);
  expect(s.opened).not.toHaveBeenCalled();
  vi.mocked(invoke).mockRejectedValueOnce({ kind: "unreachable", message: "" });
  await s.press("b-lock-2");
  expect(says()).toEqual([WORDS.unlock, WORDS.unlock]);
  expect(s.text()).toMatch(
    new RegExp(`text 2.*${WORDS.failed.unlock}${WORDS.unreachable}text 1`),
  );
});

it("offers no writing where there is none, and marks the memories that are locked", async () => {
  const s = await drawn({ store: null });
  expect([s.at("b-wr-open"), s.at("b-lock-1")]).toEqual([undefined, undefined]);
  const marks: Part[] = [];
  const look = (p: Part) => {
    if (p.attributes["aria-label"] === W.memory.page.locked) marks.push(p);
    for (const c of p.children) look(c);
  };
  const top = s.at("ml") as Part;
  look(top.children[0]);
  expect(marks).toHaveLength(1);
  look(top.children[1]);
  expect(marks).toHaveLength(1);
});

it("has no field over the results of a search, whose rows have their locks", async () => {
  const s = await drawn({
    search: {
      query: "q",
      ranked: { query: "q", rows: [row(1)] },
      hit: null,
      clear() {},
      retry() {},
    },
  });
  expect(s.at("b-wr-open")).toBeUndefined();
  expect(s.at("b-lock-1")).toBeDefined();
});

it("turns the lock on the memory's page, and with it that of the row under it", async () => {
  const s = await drawn({ page: "memory" });
  const { lock, locked, unlocked } = W.memory.page;
  expect(s.text()).toContain(lock + unlocked);
  await s.press("b-mem-lock");
  expect(s.text()).toContain(lock + locked);
  expect(s.given("b-lock-1")["aria-label"]).toBe(WORDS.unlock);
  await s.press("b-lock-1");
  expect(s.text()).toContain(lock + unlocked);
  vi.mocked(invoke).mockRejectedValueOnce({ kind: "refused", message: "no" });
  await s.press("b-mem-lock");
  expect(s.text()).toContain(WORDS.failed.lock);
  await s.draw({ store: null });
  expect(s.at("b-mem-lock")).toBeUndefined();
  expect(s.text()).toContain(lock + unlocked);
});

it("has no lock on the page of an episode", async () => {
  const s = await drawn({ page: "episode" });
  expect(s.at("b-mem-copy")).toBeDefined();
  expect(s.at("b-mem-lock")).toBeUndefined();
});
