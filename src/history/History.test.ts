import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiGet } from "../api";
import { blankPage, Part } from "../testPage";
import { W } from "../words";
import type { HistoryPage, HistoryRow, RecallRow, WriteRow } from "./data";
import { History } from "./History";

const WORDS = W.history;

vi.mock("../platform", () => ({ inApp: true }));
vi.mock("../agentMark", () => ({ AgentMark: () => null }));
vi.mock("../Loading", () => ({ Loading: () => "loading" }));
vi.mock("../memory/Unavailable", () => ({
  Unavailable: (does: { onRetry: () => void; onClear?: () => void }) => [
    createElement(
      "button",
      { type: "button", id: "retry", key: "retry", onClick: does.onRetry },
      "unavailable",
    ),
    does.onClear &&
      createElement("button", {
        type: "button",
        id: "clear",
        key: "clear",
        onClick: does.onClear,
      }),
  ],
}));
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

async function opened(onRecording?: () => void) {
  const place = new Part("DIV", document);
  const root = createRoot(place as never);
  /** Draws the screen, as chosen in the side list for the nth time. */
  const choose = (chosen: number) =>
    act(async () =>
      root.render(
        createElement(History, {
          agents: ["codex", "claude-code"],
          chosen,
          onRecording,
        }),
      ),
    );
  await choose(0);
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
  /** The parts below one, or below the whole page, that `is` holds of. */
  const all = (is: (part: Part) => boolean, from = place): Part[] =>
    from.children.flatMap((c) => [...(is(c) ? [c] : []), ...all(is, c)]);
  return {
    choose,
    text: () => place.textContent,
    textOf: (id: string) => get(id).textContent,
    all,
    /** The texts of what stands under a heading, one for each part of a class. */
    under: (title: string, className: string) => {
      const card = all((p) => p.nodeName === "SECTION").find(
        (p) => p.children[0].textContent === title,
      );
      return (
        card &&
        all((p) => p.attributes.class === className, card).map(
          (p) => p.textContent,
        )
      );
    },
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

it("shows the list from its start when chosen in the side list from a page", async () => {
  answers = (route) =>
    route === "recalls" ? page([recall(1, "x"), recall(2, "y")]) : "failed";
  const s = await opened();
  await s.press("hi-recall-1");
  expect(s.has("b-hi-back")).toBe(true);
  const before = lists().length;
  await s.choose(1);
  expect(s.has("b-hi-back")).toBe(false);
  expect(s.has("hi-recall-2")).toBe(true);
  expect(lists()).toHaveLength(before);
  // The keyboard is on the side list, where the choice was made.
  expect(s.focused()?.id).not.toBe("hi-recall-1");
  await s.press("hi-recall-2");
  expect(s.has("b-hi-back")).toBe(true);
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

it("sees the end of a list again that came into view while the list was read", async () => {
  const rows = [write(3, "store", "記憶")];
  let answer = () => {};
  answers = (_, q) =>
    q.kind === "write" && !q.before
      ? // The rows and the cursor are the same: no recall is recorded.
        new Promise((yes) => {
          answer = () => yes(page(rows, { next: "c1" }));
        })
      : page(rows, { next: q.before ? "c2" : "c1" });
  const s = await opened();
  await s.press("b-hi-kind");
  await s.press("b-hi-kind-write");
  const [seen] = ends;
  await act(async () => seen());
  expect(lastList().before).toBeUndefined();
  await act(async () => answer());
  // An observer tells of what is in view when it begins, and then of changes alone.
  expect(ends).toHaveLength(1);
  expect(ends[0]).not.toBe(seen);
  await act(async () => ends[0]());
  expect(lastList()).toMatchObject({ kind: "write", before: "c1" });
});

it("reads a list again that could not be read, or clears its filter", async () => {
  let works = false;
  answers = (_, q) => (works && !q.q ? page([recall(1, "質問")]) : "failed");
  const s = await opened();
  expect(s.has("clear")).toBe(false);
  works = true;
  await s.press("retry");
  expect(s.text()).toContain("質問");
  await s.type("鍵");
  await s.pass(250);
  expect(s.text()).toBe("unavailable");
  await s.press("clear");
  expect(s.text()).toContain("質問");
  expect(s.value()).toBe("");
});

it("does not go back to what was typed once the filter is cleared", async () => {
  answers = () => page([recall(1, "x")]);
  const s = await opened();
  await s.type("ab");
  await s.press("b-hi-clear");
  await s.pass(1000);
  expect(s.value()).toBe("");
  expect(lists().every(([, q]) => q.q === undefined)).toBe(true);
});

it("says that there is nothing only of a list that was read to its end", async () => {
  let answer = () => {};
  let empty = true;
  answers = (_, q) =>
    q.agent || empty
      ? page([], { next: q.agent ? null : "c1" })
      : new Promise((yes) => {
          answer = () => yes(page([recall(1, "質問")]));
        });
  const s = await opened();
  // A page without rows that others follow.
  expect(s.text()).toContain(WORDS.loading);
  expect(s.text()).not.toContain(WORDS.noMatch);
  expect(s.text()).not.toContain(WORDS.nothingYet);
  await s.press("b-hi-agent");
  await s.press("b-hi-agent-codex");
  expect(s.text()).toContain(WORDS.noMatch);
  // Until the whole list is there, the rows are still those of the filter.
  empty = false;
  await s.press("b-hi-clear");
  expect(s.text()).toContain(WORDS.noMatch);
  await act(async () => answer());
  expect(s.text()).toContain("質問");
});

it("gives a long question in full below its heading, and a short one once", async () => {
  const long = "長い質問".repeat(200);
  answers = (route) =>
    route === "recalls"
      ? page([recall(1, long), recall(2, "短い")])
      : { ...recall(1, ""), returned: [], trace: null, records: {} };
  const s = await opened();
  await s.press("hi-recall-1");
  const body = () => s.under(WORDS.question, "hi-body");
  expect(body()).toEqual([`${long.slice(0, 600)}…`]);
  await s.pressText(WORDS.showAll);
  expect(body()).toEqual([long]);
  await s.press("b-hi-back");
  await s.press("hi-recall-2");
  expect(body()).toBeUndefined();
});

it("tells of a recall what it was, what it returned and how long it took", async () => {
  const row = { returned: 7, ms: 41.6 };
  answers = () =>
    page([
      { ...recall(1, "深い"), ...row, deep: true, returned_ref: true },
      { ...recall(2, "組み立て"), ...row, tool: "reconstruct" },
      { ...recall(3, "候補"), ...row, returned_ref: false },
    ]);
  const s = await opened();
  const said = (text: string) =>
    `12:00${WORDS.kinds.recall}codex${text}${WORDS.count(7)}42 ms`;
  expect(s.textOf("hi-recall-1")).toBe(
    said(`深い${WORDS.deep}${WORDS.returnedIt}`),
  );
  expect(s.textOf("hi-recall-2")).toBe(said("組み立てreconstruct"));
  expect(s.textOf("hi-recall-3")).toBe(said(`候補${WORDS.candidateOnly}`));
});

/** What the parts of one record say, together. */
const said = (...parts: string[]) => parts.join("");

/** A recall with its trace as the service sends it: ten candidates, of which the first is
 * the best, eight past the gate, six kept, and one more record added beside them. */
const traced = (tool: string) => {
  const refs = Array.from({ length: 10 }, (_, i) => `mem:${i + 1}`);
  const recorded = {
    gate: {
      decisions: refs.map((ref, i) => ({
        ref,
        signal: "cosine",
        score: (9 - i) / 10,
        passed: i < 8,
      })),
      thresholds: { cosine: 0.15 },
    },
    autocut: { kept: 6, dropped: ["mem:7", "mem:8"] },
    order: { cut_by_count: [] },
    reservation: [{ ref: "mem:11" }],
  };
  const best = [...refs.slice(0, 6), "mem:11"];
  return {
    ...recall(1, "質問"),
    tool,
    returned: tool === "recall" ? best.reverse() : ["mem:1"],
    trace: tool === "recall" ? recorded : { recall: recorded },
    records: Object.fromEntries(
      refs.map((ref, i) => [
        ref,
        i === 9
          ? { text: null, missing: true }
          : { text: `本文${i + 1}`, missing: false },
      ]),
    ),
  };
};

it("shows how a recall came to what it returned, and what it left", async () => {
  answers = (route) =>
    route === "recalls" ? page([recall(1, "質問")]) : traced("recall");
  const s = await opened();
  await s.press("hi-recall-1");
  const { stages } = WORDS;
  const list = s.all((p) => p.attributes.class === "hi-stages")[0];
  expect(list.children.map((c) => c.textContent)).toEqual([
    `${stages.candidates}10`,
    `${stages.passed}8−2`,
    `${stages.kept}6−2`,
    `${stages.returned}7+1`,
  ]);
  const bars = s.all((p) => p.nodeName === "I", list);
  expect(bars.map((b) => (b.style as { width?: string }).width)).toEqual([
    "100%",
    "80%",
    "60%",
    "70%",
  ]);
  const { reasons, score } = WORDS;
  expect(s.under(stages.returned, "mi")).toEqual([
    said("本文1", "mem:1", score("0.900")),
    said("本文2", "mem:2", score("0.800")),
    said("本文3", "mem:3", score("0.700")),
    said("本文4", "mem:4", score("0.600")),
    said("本文5", "mem:5", score("0.500")),
    said("本文6", "mem:6", score("0.400")),
    said("", "mem:11", WORDS.reserved),
  ]);
  expect(s.under(WORDS.left, "mi")).toEqual([
    said("本文7", "mem:7", reasons.drop),
    said("本文8", "mem:8", reasons.drop),
    said("本文9", "mem:9", reasons.score("0.100", "0.150")),
    said(WORDS.unreadable, "mem:10", reasons.score("0.000", "0.150")),
  ]);
});

it("calls what a reconstruct returned by its own name", async () => {
  answers = (route) =>
    route === "recalls"
      ? page([{ ...recall(1, "質問"), tool: "reconstruct" }])
      : traced("reconstruct");
  const s = await opened();
  await s.press("hi-recall-1");
  expect(s.under(WORDS.items, "mi")).toEqual([
    said("本文1", "mem:1", WORDS.score("0.900")),
  ]);
  expect(s.under(WORDS.stagesTitle, "last")).toEqual([`${WORDS.items}1−5`]);
  expect(s.under(WORDS.stages.returned, "mi")).toBeUndefined();
});

it("shows the ten best of a long list, and the others on request", async () => {
  const refs = Array.from({ length: 14 }, (_, i) => `mem:${i + 1}`);
  answers = (route) =>
    route === "recalls"
      ? page([recall(1, "質問")])
      : {
          ...recall(1, "質問"),
          returned: [...refs].reverse(),
          trace: {},
          records: {},
        };
  const s = await opened();
  await s.press("hi-recall-1");
  const shown = () => s.under(WORDS.stages.returned, "mi");
  expect(shown()).toEqual(refs.slice(0, 10));
  await s.pressText(WORDS.showAll);
  expect(shown()).toEqual(refs);
});

it("names the records of a write to many, and says how many it does not", async () => {
  const many: WriteRow = {
    ...write(3, "import_memories", null),
    refs: ["mem:1", "mem:2", "ep:3", "mem:4", "mem:5"],
    n: 12,
    detail: { counts: { memories: 11, episodes: 1 }, refs_dropped: 7 },
    records: {
      "mem:1": { text: "一つ目", missing: false },
      "mem:2": { text: null, missing: true },
      "ep:3": { text: "要約", missing: false },
    },
  };
  const repair: WriteRow = {
    ...write(4, "check_health", "直した記憶"),
    n: 40,
    detail: { checks: { orphans: 40 } },
  };
  const whole: WriteRow = { ...many, id: 5, n: 5, detail: {} };
  answers = () => page([many, repair, whole]);
  const s = await opened();
  await s.press("hi-write-3");
  const records = (className: string) => s.under(WORDS.records, className);
  expect(records("mi")).toEqual([
    said("一つ目", "mem:1"),
    said(WORDS.deleted, "mem:2"),
    said("要約", "ep:3"),
  ]);
  expect(records("hi-refs")).toEqual([said("mem:4", "mem:5")]);
  expect(records("hi-note")).toEqual([WORDS.restOfRefs(7)]);

  await s.press("b-hi-back");
  await s.press("hi-write-4");
  expect(records("mi")).toEqual([said("直した記憶", "mem:12")]);
  expect(records("hi-note")).toEqual([WORDS.restOfRefs(39)]);

  await s.press("b-hi-back");
  await s.press("hi-write-5");
  expect(records("hi-refs")).toEqual([said("mem:4", "mem:5")]);
  expect(records("hi-note")).toEqual([]);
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

it("says of a history without rows that recalls are not recorded where that can be changed", async () => {
  const known = {
    decided_by: "default",
    store_choice: null,
    recalls_kept: 200,
  };
  const shows = async (recording: object, onRecording?: () => void) => {
    answers = () => page([], { recording: recording as never });
    const s = await opened(onRecording);
    const shown = [s.text(), s.has("b-hi-recording")];
    if (s.has("b-hi-recording")) await s.press("b-hi-recording");
    await end();
    return shown;
  };
  const nothing = WORDS.title + WORDS.nothingYet;
  const off = { ...known, recalls: false, writes: true };
  const lead = vi.fn();
  expect(await shows(off, lead)).toEqual([
    nothing + WORDS.recallsOff + WORDS.toRecording,
    true,
  ]);
  expect(lead).toHaveBeenCalledTimes(1);
  expect(await shows({ ...off, recalls: true }, lead)).toEqual([
    nothing,
    false,
  ]);
  // In a browser, and where the service has no such choice, nothing can be done about it.
  expect(await shows(off)).toEqual([nothing, false]);
  expect(await shows({ recalls: false, writes: true }, lead)).toEqual([
    nothing,
    false,
  ]);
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
