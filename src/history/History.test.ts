import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiGet } from "../api";
import { blankPage, Part } from "../testPage";
import type { HistoryPage, HistoryRow, RecallRow, WriteRow } from "./data";
import { History } from "./History";
import { WORDS } from "./words";

vi.mock("../platform", () => ({ inApp: true }));
vi.mock("../agentMark", () => ({ AgentMark: () => null }));
vi.mock("../Loading", () => ({ Loading: () => "loading" }));
vi.mock("../memory/Unavailable", () => ({ Unavailable: () => "unavailable" }));
vi.mock("../api", async (real) => ({
  ...(await real<typeof import("../api")>()),
  apiGet: vi.fn(),
}));

const at = "2026-12-25T03:00:00Z";
const common = { at, agent_id: "codex", project_id: "", channel: "" };
const recall = (id: number, query: string): RecallRow => ({
  ...common,
  kind: "recall",
  id,
  tool: "recall",
  deep: false,
  query,
  returned: 1,
  ms: 1,
});
const write = (id: number, tool: string, text: string | null): WriteRow => ({
  ...common,
  kind: "write",
  id,
  tool,
  via: "mcp",
  refs: ["mem:12"],
  n: 1,
  detail: {},
  records: { "mem:12": { text, missing: text === null } },
});
const page = (
  rows: HistoryRow[],
  rest: Partial<HistoryPage> = {},
): HistoryPage => ({
  rows,
  next: null,
  recording: { recalls: true, writes: true },
  dropped: 0,
  ...rest,
});

type Query = Record<string, string>;
let asked: [string, Query][] = [];
/** What the service answers; a string is a failure. */
let answers: (route: string, query: Query) => unknown;
let ends: (() => void)[] = [];
let end = async () => {};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(at));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { page, window } = blankPage();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", page);
  ends = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(hear: (entries: object[]) => void) {
        const seen = () => hear([{ isIntersecting: true }]);
        ends.push(seen);
        this.disconnect = () => {
          ends = ends.filter((e) => e !== seen);
        };
      }
      observe() {}
      disconnect: () => void;
    },
  );
  asked = [];
  vi.mocked(apiGet).mockImplementation((async (route: string, query = {}) => {
    asked.push([route, query]);
    const answer = answers(route, query);
    if (answer === undefined || typeof answer === "string")
      throw { kind: "http", status: answer === "gone" ? 404 : 500 };
    return answer;
  }) as never);
});
afterEach(async () => {
  await end();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const given = (part: Part) => {
  const key = Object.keys(part).find((k) => k.startsWith("__reactProps$"));
  return (part as unknown as Record<string, Record<string, never>>)[key ?? ""];
};

async function opened() {
  const place = new Part("DIV", document);
  const root = createRoot(place as never);
  await act(async () =>
    root.render(createElement(History, { agents: ["codex", "claude-code"] })),
  );
  end = async () => {
    end = async () => {};
    await act(async () => root.unmount());
  };
  const get = (id: string) => {
    const part = place.find((p) => p.id === id);
    if (!part) throw new Error(`no ${id}`);
    return part;
  };
  const press = (target: Part) =>
    act(async () => {
      const click = {
        type: "click",
        target,
        button: 0,
        stopPropagation() {},
        preventDefault() {},
      };
      for (const hear of place.listeners) hear(click);
    });
  return {
    text: () => place.textContent,
    has: (id: string) => !!place.find((p) => p.id === id),
    main: () => place.find((p) => p.nodeName === "MAIN") as Part,
    press: (id: string) => press(get(id)),
    pressText: (text: string) =>
      press(
        place.find(
          (p) => p.nodeName === "BUTTON" && p.textContent === text,
        ) as Part,
      ),
    type: (value: string, composing = false) =>
      act(async () =>
        (given(get("hi-q")).onChange as (e: object) => void)({
          target: { value },
          nativeEvent: { isComposing: composing },
        }),
      ),
    composed: (value: string) =>
      act(async () =>
        (given(get("hi-q")).onCompositionEnd as (e: object) => void)({
          currentTarget: { value },
        }),
      ),
    pass: (ms: number) => act(async () => vi.advanceTimersByTime(ms)),
    value: () => given(get("hi-q")).value,
    focused: () =>
      (document as unknown as { activeElement?: Part }).activeElement,
  };
}
const lists = () => asked.filter(([route]) => route === "recalls");
const lastList = () => lists()[lists().length - 1][1];

it("opens a row as a page, and comes back to the list as it was", async () => {
  answers = (route) =>
    route === "recalls"
      ? page([recall(2, "二番目の質問"), recall(1, "一番目の質問")])
      : { ...recall(1, ""), returned: ["mem:1"], trace: {}, records: {} };
  const s = await opened();
  await s.type("質問");
  await s.pass(250);
  const main = s.main() as Part & { scrollTop: number };
  main.scrollTop = 340;
  const before = lists().length;
  await s.press("hi-recall-1");
  expect(asked[asked.length - 1]).toEqual(["recall", { id: "1" }]);
  expect(s.text()).not.toContain("二番目の質問");
  expect(s.focused()?.nodeName).toBe("H1");
  expect(s.focused()?.textContent).toBe("一番目の質問");

  await s.press("b-hi-back");
  expect(s.text()).toContain("二番目の質問");
  expect(s.value()).toBe("質問");
  expect((s.main() as Part & { scrollTop: number }).scrollTop).toBe(340);
  expect(s.focused()?.id).toBe("hi-recall-1");
  // The rows are those that were there, not read again.
  expect(lists()).toHaveLength(before);
});

it("asks for what is typed after a pause, and not for what is being composed", async () => {
  answers = () => page([recall(1, "x")]);
  const s = await opened();
  await s.type("a");
  await s.pass(200);
  await s.type("ab");
  await s.pass(249);
  expect(lists()).toHaveLength(1);
  await s.pass(1);
  expect(lists()).toHaveLength(2);
  expect(lastList().q).toBe("ab");

  await s.type("abに", true);
  await s.pass(1000);
  expect(lists()).toHaveLength(2);
  await s.composed("ab日");
  await s.pass(250);
  expect(lastList().q).toBe("ab日");
});

it("narrows by kind and agent together, and clears it all at once", async () => {
  answers = (_, q) =>
    page(q.agent && q.tool ? [] : [recall(1, "x")], {
      recording: { recalls: false, writes: true },
    });
  const s = await opened();
  expect(s.text()).toContain(WORDS.recallsOff);
  expect(s.has("b-hi-clear")).toBe(false);
  await s.press("b-hi-agent");
  await s.press("b-hi-agent-codex");
  expect(lastList()).toMatchObject({ kind: "all", agent: "codex" });
  await s.press("b-hi-kind");
  await s.press("b-hi-kind-store");
  expect(lastList()).toMatchObject({ tool: "store", agent: "codex" });
  // Of the writes alone it is no news that recalls are not recorded.
  expect(s.text()).not.toContain(WORDS.recallsOff);
  expect(s.text()).toContain(WORDS.noMatch);
  await s.press("b-hi-clear");
  expect(lastList()).toEqual({ kind: "all", limit: "50" });
  expect(s.text()).not.toContain(WORDS.noMatch);
  expect(s.focused()?.id).toBe("hi-q");
});

it("reads on at the end of the rows, and says when it cannot", async () => {
  let works = false;
  answers = (_, q) =>
    !q.before
      ? page([recall(9, "新しい質問")], { next: "c1" })
      : works
        ? page([recall(8, "前の質問")])
        : "failed";
  const s = await opened();
  await act(async () => ends[0]());
  expect(lastList().before).toBe("c1");
  expect(s.text()).toContain("新しい質問");
  expect(s.text()).toContain(WORDS.moreFailed);
  works = true;
  await s.press("b-hi-more");
  expect(s.text()).toContain("前の質問");
  expect(s.text()).not.toContain(WORDS.moreFailed);
  expect(ends).toHaveLength(0);
});

it("says one thing of a history without rows, and of an older service", async () => {
  answers = () => page([], { recording: { recalls: false, writes: true } });
  let s = await opened();
  expect(s.text()).toBe(WORDS.title + WORDS.nothingYet);
  await end();
  answers = () => ({ exists: true, rows: [], total: 0 });
  s = await opened();
  expect(s.text()).toBe(WORDS.title + WORDS.tooOld);
  await end();
  answers = () => "failed";
  s = await opened();
  expect(s.text()).toBe("unavailable");
});

it("says that writes were lost", async () => {
  answers = () => page([recall(1, "x")], { dropped: 2 });
  expect((await opened()).text()).toContain(WORDS.dropped);
});

it("shows a write by its record in full, and what else was done with it", async () => {
  const others = Array.from({ length: 10 }, (_, i) => recall(20 + i, `他${i}`));
  answers = (route, q) =>
    route === "memory"
      ? { content: "今の内容\n続き" }
      : q.q
        ? page(others, { next: "c1" })
        : page([write(3, "update_memory", "今の内容 …")]);
  const s = await opened();
  await s.press("hi-write-3");
  expect(asked).toContainEqual(["memory", { id: "12" }]);
  expect(lastList()).toEqual({ kind: "all", q: "mem:12", limit: "10" });
  expect(s.text()).toContain("今の内容\n続き");
  expect(s.text()).toContain(WORDS.notKept);
  expect(s.text()).toContain("他9");

  // A page from there still goes back to the list, at the row it was left at.
  answers = () => "failed";
  await s.press("hi-recall-20");
  await s.press("b-hi-back");
  expect(s.focused()?.id).toBe("hi-write-3");
});

it("goes from a record's page to the list of that record", async () => {
  answers = (_, q) =>
    page([write(3, "store", q.q ? "一件" : "今の内容")], {
      next: q.limit === "10" ? "c1" : null,
    });
  const s = await opened();
  await s.press("b-hi-kind");
  await s.press("b-hi-kind-store");
  await s.press("hi-write-3");
  await s.pressText(WORDS.wholeHistory("mem:12"));
  expect(lastList()).toEqual({ kind: "all", q: "mem:12", limit: "50" });
  expect(s.value()).toBe("mem:12");
  expect(s.text()).toContain("一件");
  expect(s.focused()?.textContent).toBe(WORDS.title);
});

it("does not ask for a record that is gone", async () => {
  answers = () => page([write(3, "delete_memory", null)]);
  const s = await opened();
  await s.press("hi-write-3");
  expect(asked.map(([route]) => route)).not.toContain("memory");
  expect(s.text()).toContain(WORDS.gone);
  // One that was deleted since the list was read keeps the start that came with its row.
  await s.press("b-hi-back");
  answers = (route) =>
    route === "recalls"
      ? page([write(4, "store", "長い内容".repeat(20))])
      : "gone";
  await s.type("x");
  await s.pass(250);
  await s.press("hi-write-4");
  expect(s.text()).toContain("長い内容".repeat(20));
  expect(s.text()).not.toContain(WORDS.pageFailed);
});

it("offers to read a page again that could not be read", async () => {
  answers = (route) =>
    route === "recalls" ? page([recall(1, "x")]) : "failed";
  const s = await opened();
  await s.press("hi-recall-1");
  expect(s.text()).toContain(WORDS.pageFailed);
  answers = () => ({
    ...recall(1, "x"),
    returned: ["mem:7"],
    trace: null,
    records: { "mem:7": { text: "返された記憶", missing: false } },
  });
  await s.press("b-hi-page");
  expect(s.text()).toContain("返された記憶");
  expect(s.text()).not.toContain(WORDS.stagesTitle);
});

it("reads an episode from where the episodes are", async () => {
  const episode: WriteRow = {
    ...write(3, "archive_episode", null),
    refs: ["ep:4"],
    records: { "ep:4": { text: "要約の始め…", missing: false } },
  };
  answers = (route) =>
    route === "episode" ? { summary: "要約の全文" } : page([episode]);
  const s = await opened();
  await s.press("hi-write-3");
  expect(asked).toContainEqual(["episode", { id: "4" }]);
  expect(s.text()).toContain("要約の全文");
});
