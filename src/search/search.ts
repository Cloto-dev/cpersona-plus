// The search's logic apart from the screens, as in the design prototype: where the
// results go, what the bar says, which results it lists, and what Enter picks.
import type { EpisodeRow, MemoryRow } from "../api";
import type { MemoryScreen, View } from "../screens";
import type { Ranked } from "./rank";

/** Where the results go: the memory list, the episode list or the graph view. */
export type Dest = "list" | "eps" | "net";

export const PLACE: Record<Dest, string> = {
  list: "記憶の一覧",
  eps: "エピソード",
  net: "グラフビュー",
};

/** Typing is applied once it pauses this long, in milliseconds. */
export const PAUSE = 180;
/** The bar lists this many of the best results. */
export const TOP = 5;
/** The graph view lights at most this many hits: a recall returns a few, not every
 * text that shares a word with the query. */
export const GRAPH_HITS = 30;

/** The episode list and the graph view take the results while they are open; any
 * other screen sends them to the memory list. */
export function destOf(view: View, screen: MemoryScreen): Dest {
  if (view === "mem" && screen === "episodes") return "eps";
  if (view === "mem" && screen === "network") return "net";
  return "list";
}

/** What a destination asks the ranker for: the graph view lights memories. */
export type Kind = "memories" | "episodes";
export const kindOf = (dest: Dest): Kind =>
  dest === "eps" ? "episodes" : "memories";

/** Whether applying `query` opens the memory list: when there is a query, the
 * results go to the list, and another screen is open. */
export function opensList(
  view: View,
  screen: MemoryScreen,
  query: string,
): boolean {
  return (
    query !== "" &&
    destOf(view, screen) === "list" &&
    !(view === "mem" && screen === "list")
  );
}

/** The bar's count: where the results go and, once results are shown, how many. */
export function countText(dest: Dest, n: number | null): string {
  return n === null ? `${PLACE[dest]}に表示` : `${PLACE[dest]}に${n}件`;
}

/** The arrow keys move the selection through the listed results, from the last
 * round to the first and back. */
export function cycle(sel: number, length: number, down: boolean): number {
  return (sel + (down ? 1 : length - 1)) % length;
}

/** A ranking the app holds, with what it was asked for. */
export type Answer =
  | { kind: "memories"; ranked: Ranked<MemoryRow> }
  | { kind: "episodes"; ranked: Ranked<EpisodeRow> };

/** One of the results the bar lists. `key` is the row's data-k on the lists. */
export interface Hit {
  key: string;
  id: number;
  text: string;
  agent: string;
}

/** The graph view's hits: the best memories it draws, at most GRAPH_HITS. A memory
 * the graph does not draw has no point to light, so the next one takes its place. */
export function graphHits(
  ranked: readonly MemoryRow[],
  drawn: ReadonlySet<number>,
): MemoryRow[] {
  const hits: MemoryRow[] = [];
  for (const r of ranked) {
    if (!drawn.has(r.id)) continue;
    hits.push(r);
    if (hits.length === GRAPH_HITS) break;
  }
  return hits;
}

/** What the search shows for a destination. */
export interface Results {
  /** The query the shown results are for; null when none are shown. */
  query: string | null;
  /** How many results there are; null when none are shown. */
  n: number | null;
  /** The best few, for the bar. */
  top: Hit[];
  /** The graph view's hits, best first; null when it has none to light. */
  graph: number[] | null;
}

const NONE: Results = { query: null, n: null, top: [], graph: null };

const memoryHit = (r: MemoryRow): Hit => ({
  key: `rl-${r.id}`,
  id: r.id,
  text: r.snippet,
  agent: r.agent_id,
});

/** The results for `dest` from the ranking held, if it is the kind `dest` shows.
 * The graph view's need the memories it draws (`drawn`, null until it is drawn). */
export function results(
  dest: Dest,
  answer: Answer | null,
  drawn: ReadonlySet<number> | null,
): Results {
  if (!answer || answer.kind !== kindOf(dest) || "error" in answer.ranked)
    return NONE;
  const { query } = answer.ranked;
  if (answer.kind === "episodes") {
    const { rows } = answer.ranked;
    return {
      query,
      n: rows.length,
      top: rows.slice(0, TOP).map((e) => ({
        key: `ep-${e.id}`,
        id: e.id,
        text: e.snippet,
        agent: e.agent_id,
      })),
      graph: null,
    };
  }
  const { rows } = answer.ranked;
  if (dest === "list")
    return {
      query,
      n: rows.length,
      top: rows.slice(0, TOP).map(memoryHit),
      graph: null,
    };
  if (!drawn) return { ...NONE, query };
  const hits = graphHits(rows, drawn);
  return {
    query,
    n: hits.length,
    top: hits.slice(0, TOP).map(memoryHit),
    graph: hits.map((r) => r.id),
  };
}

/** A result picked from the bar: the `index`-th it lists for `query` in `dest`. */
export interface Pick {
  dest: Dest;
  query: string;
  index: number;
}

/** What Enter does. A query that differs from the one applied is applied. Then a
 * result is picked: the selected one when the bar lists the results for the query,
 * else the first, once the query's results arrive. An empty query picks nothing. */
export function enter(
  typed: string,
  applied: string,
  shown: string | null,
  sel: number,
  dest: Dest,
): { apply: string | null; pick: Pick | null } {
  const query = typed.trim();
  const apply = query === applied ? null : query;
  if (!query) return { apply, pick: null };
  const listed = apply === null && shown === query;
  return { apply, pick: { dest, query, index: listed ? sel : 0 } };
}

/** The result a pick names, once the bar lists the results it was made from. */
export function picked(
  pick: Pick | null,
  dest: Dest,
  shown: Results,
): Hit | null {
  if (!pick || pick.dest !== dest || pick.query !== shown.query) return null;
  return shown.top[pick.index] ?? null;
}

/** Numbers the requests, so an answer that comes back after a later request was
 * made is dropped. */
export function latest() {
  let n = 0;
  return {
    next: () => ++n,
    isLatest: (ticket: number) => ticket === n,
  };
}
