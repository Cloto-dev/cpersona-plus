import { describe, expect, it } from "vitest";
import type { EpisodeRow, MemoryRow } from "../api";
import {
  type Answer,
  barText,
  countText,
  cycle,
  destOf,
  enter,
  GRAPH_HITS,
  graphHits,
  latest,
  notes,
  opensList,
  picked,
  results,
  TOP,
} from "./search";

const memory = (id: number): MemoryRow => ({
  id,
  agent_id: `agent-${id % 3}`,
  project_id: "",
  channel: "",
  timestamp: "2026-12-20T10:00:00Z",
  snippet: `memory ${id}`,
  recall_count: 0,
  locked: false,
});
const episode = (id: number): EpisodeRow => ({
  id,
  agent_id: "agent-0",
  project_id: "",
  channel: "",
  start_time: null,
  end_time: null,
  created_at: "2026-12-20 18:00:00",
  resolved: false,
  keywords: "",
  snippet: `episode ${id}`,
});
const memories = (query: string, ids: number[]): Answer => ({
  kind: "memories",
  ranked: { query, rows: ids.map(memory) },
});
const range = (from: number, n: number) =>
  Array.from({ length: n }, (_, i) => from + i);

describe("destOf", () => {
  it("sends the results to the episode list and the graph view while they are open", () => {
    expect(destOf("mem", "episodes")).toBe("eps");
    expect(destOf("mem", "network")).toBe("net");
  });

  it("sends them to the memory list from every other screen", () => {
    expect(destOf("mem", "list")).toBe("list");
    expect(destOf("mem", "overview")).toBe("list");
    expect(destOf("mem", "profiles")).toBe("list");
    expect(destOf("conn", "episodes")).toBe("list");
    expect(destOf("set", "network")).toBe("list");
  });
});

describe("opensList", () => {
  it("opens the memory list for a query applied on another screen", () => {
    expect(opensList("mem", "overview", "login")).toBe(true);
    expect(opensList("proc", "list", "login")).toBe(true);
  });

  it("stays on the memory list, the episode list and the graph view", () => {
    expect(opensList("mem", "list", "login")).toBe(false);
    expect(opensList("mem", "episodes", "login")).toBe(false);
    expect(opensList("mem", "network", "login")).toBe(false);
  });

  it("changes nothing for an empty query", () => {
    expect(opensList("mem", "overview", "")).toBe(false);
    expect(opensList("conn", "list", "")).toBe(false);
  });
});

describe("countText", () => {
  it("says where the results go before any are shown", () => {
    expect(countText("list", null)).toBe("記憶の一覧に表示");
    expect(countText("eps", null)).toBe("エピソードに表示");
    expect(countText("net", null)).toBe("グラフビューに表示");
  });

  it("counts the results, none included", () => {
    expect(countText("list", 12)).toBe("記憶の一覧に12件");
    expect(countText("net", 0)).toBe("グラフビューに0件");
  });
});

describe("barText", () => {
  const failed: Answer = {
    kind: "memories",
    ranked: {
      query: "login",
      error: { kind: "http", status: 429, message: "busy" },
    },
  };

  it("counts the results of the query applied", () => {
    expect(barText("list", "login", memories("login", [1, 2]), 2)).toBe(
      "記憶の一覧に2件",
    );
  });

  it("says a search runs until the answer to the query applied comes", () => {
    expect(barText("list", "login", null, null)).toBe("検索中…");
    expect(barText("list", "login", memories("log", [1, 2]), 2)).toBe(
      "検索中…",
    );
    expect(barText("eps", "signin", failed, null)).toBe("検索中…");
  });

  it("says that the search failed", () => {
    expect(barText("list", "login", failed, null)).toBe("検索エラー");
  });

  it("says where the results go without a query", () => {
    expect(barText("eps", "", failed, null)).toBe("エピソードに表示");
  });

  it("gives no count until the graph view is drawn", () => {
    expect(barText("net", "login", memories("login", [1]), null)).toBe(
      "グラフビューに表示",
    );
  });
});

describe("notes", () => {
  const WORDS =
    "埋め込みモデルを使用せずに検索された結果が含まれています。意味が近く表現が異なる内容は見つからないことがあります。";
  const all = { searched: 3, readable: 3 };

  it("says nothing of a ranking that lacks nothing, or ranked nothing", () => {
    expect(notes({ rows: [], vector: "used", agents: all })).toEqual([]);
    const none = { searched: 0, readable: 0 };
    expect(notes({ rows: [], vector: null, agents: none })).toEqual([]);
  });

  it("says that the embedding model was not used, for all agents or some", () => {
    for (const vector of ["off", "unavailable", "partial"])
      expect(notes({ rows: [], vector, agents: all })).toEqual([WORDS]);
  });

  it("says how many agents were searched when some were left out", () => {
    const agents = { searched: 2, readable: 5 };
    expect(notes({ rows: [], vector: "used", agents })).toEqual([
      "タイムアウトのため、エージェント5件のうち2件のみを検索しました。",
    ]);
    expect(notes({ rows: [], vector: "off", agents })).toHaveLength(2);
  });

  it("goes with the results on every screen that shows them", () => {
    const ranked = { query: "login", vector: "off" };
    const m: Answer = {
      kind: "memories",
      ranked: { ...ranked, rows: [memory(1)] },
    };
    const e: Answer = {
      kind: "episodes",
      ranked: { ...ranked, rows: [episode(1)] },
    };
    expect(results("list", m, null).notes).toEqual([WORDS]);
    expect(results("net", m, new Set([1])).notes).toEqual([WORDS]);
    expect(results("eps", e, null).notes).toEqual([WORDS]);
  });
});

describe("cycle", () => {
  it("moves down and wraps from the last to the first", () => {
    expect(cycle(0, 5, true)).toBe(1);
    expect(cycle(4, 5, true)).toBe(0);
  });

  it("moves up and wraps from the first to the last", () => {
    expect(cycle(3, 5, false)).toBe(2);
    expect(cycle(0, 5, false)).toBe(4);
  });
});

describe("graphHits", () => {
  it("keeps the ranking's order and skips memories the graph does not draw", () => {
    const hits = graphHits([5, 1, 9, 3].map(memory), new Set([1, 3, 5]));
    expect(hits.map((r) => r.id)).toEqual([5, 1, 3]);
  });

  it("lights at most 30, taking drawn memories past the undrawn ones", () => {
    const ranked = range(1, 80).map(memory);
    const drawn = new Set(range(1, 80).filter((id) => id % 2 === 0));
    const hits = graphHits(ranked, drawn);
    expect(GRAPH_HITS).toBe(30);
    expect(hits).toHaveLength(30);
    expect(hits[0].id).toBe(2);
    expect(hits[29].id).toBe(60);
  });
});

describe("results", () => {
  it("lists the first five memories for the memory list and counts them all", () => {
    const r = results("list", memories("login", range(1, 8)), null);
    expect(TOP).toBe(5);
    expect(r.query).toBe("login");
    expect(r.n).toBe(8);
    expect(r.top.map((h) => h.key)).toEqual([
      "rl-1",
      "rl-2",
      "rl-3",
      "rl-4",
      "rl-5",
    ]);
    expect(r.top[1]).toEqual({
      key: "rl-2",
      id: 2,
      text: "memory 2",
      agent: "agent-2",
    });
    expect(r.graph).toBeNull();
  });

  it("lists episodes for the episode list", () => {
    const answer: Answer = {
      kind: "episodes",
      ranked: { query: "dates", rows: [4, 2].map(episode) },
    };
    const r = results("eps", answer, null);
    expect(r.n).toBe(2);
    expect(r.top.map((h) => h.key)).toEqual(["ep-4", "ep-2"]);
  });

  it("shows nothing from a ranking of the other kind", () => {
    expect(results("eps", memories("login", [1, 2]), null)).toMatchObject({
      query: null,
      n: null,
      top: [],
    });
    const answer: Answer = {
      kind: "episodes",
      ranked: { query: "dates", rows: [episode(1)] },
    };
    expect(results("list", answer, null).n).toBeNull();
  });

  it("shows nothing for a failed ranking", () => {
    const answer: Answer = {
      kind: "memories",
      ranked: {
        query: "login",
        error: { kind: "unreachable", message: "no service" },
      },
    };
    expect(results("list", answer, null)).toMatchObject({ n: null, top: [] });
  });

  it("counts and lists only the memories the graph view draws", () => {
    const r = results(
      "net",
      memories("login", [7, 8, 9, 10]),
      new Set([8, 10]),
    );
    expect(r.n).toBe(2);
    expect(r.graph).toEqual([8, 10]);
    expect(r.top.map((h) => h.id)).toEqual([8, 10]);
  });

  it("says how many results the graph view does not draw", () => {
    const said = (ranked: number[], drawn: number[]) =>
      results("net", memories("login", ranked), new Set(drawn)).notes;
    const note = (n: number) => [
      `グラフビューには新しい記憶のみが表示されるため、検索結果のうち${n}件は表示されていません。`,
    ];
    expect(said([7, 8, 9], [8])).toEqual(note(2));
    expect(said([7, 8, 9], [1])).toEqual(note(3));
    expect(said([7, 8, 9], [7, 8, 9, 10])).toEqual([]);
    // The ones drawn past the 30 lit are not counted.
    expect(said(range(1, 50), range(1, 49))).toEqual(note(1));
    // The memory list shows them all.
    expect(
      results("list", memories("login", [7, 8, 9]), new Set([8])).notes,
    ).toEqual([]);
  });

  it("waits for the graph view to be drawn before it counts", () => {
    const r = results("net", memories("login", [7, 8]), null);
    expect(r).toMatchObject({ query: "login", n: null, graph: null });
  });
});

describe("enter", () => {
  it("applies a changed query and picks the first of its results", () => {
    expect(enter(" signin ", "login", "login", 3, "list")).toEqual({
      apply: "signin",
      pick: { dest: "list", query: "signin", index: 0 },
    });
  });

  it("picks the selected result when the bar lists the query's results", () => {
    expect(enter("login", "login", "login", 3, "eps")).toEqual({
      apply: null,
      pick: { dest: "eps", query: "login", index: 3 },
    });
  });

  it("picks the first result once they arrive when an earlier query's are listed", () => {
    expect(enter("login", "login", "log", 3, "list")).toEqual({
      apply: null,
      pick: { dest: "list", query: "login", index: 0 },
    });
  });

  it("clears the search for an empty query and picks nothing", () => {
    expect(enter("  ", "login", "login", 0, "list")).toEqual({
      apply: "",
      pick: null,
    });
    expect(enter("", "", null, 0, "list")).toEqual({ apply: null, pick: null });
  });
});

describe("picked", () => {
  const shown = results("list", memories("login", [4, 5, 6]), null);

  it("is the result the pick names", () => {
    expect(
      picked({ dest: "list", query: "login", index: 1 }, "list", shown)?.key,
    ).toBe("rl-5");
  });

  it("waits until the results for the pick's query are listed", () => {
    expect(
      picked({ dest: "list", query: "signin", index: 0 }, "list", shown),
    ).toBeNull();
  });

  it("is nothing on another screen, or past the listed results", () => {
    expect(
      picked({ dest: "eps", query: "login", index: 0 }, "list", shown),
    ).toBeNull();
    expect(
      picked({ dest: "list", query: "login", index: 3 }, "list", shown),
    ).toBeNull();
  });
});

describe("latest", () => {
  it("drops an answer to a request made before the last one", () => {
    const tickets = latest();
    const first = tickets.next();
    const second = tickets.next();
    expect(tickets.isLatest(first)).toBe(false);
    expect(tickets.isLatest(second)).toBe(true);
  });
});
