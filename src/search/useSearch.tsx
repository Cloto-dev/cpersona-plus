// One search for the whole window, as in the design prototype: the bar opens from the
// rail's search button or Cmd/Ctrl+K, and the results go to the screen that is open.
// The memory list and the episode list show the ranking, the graph view lights the
// hits, and any other screen opens the memory list. The query stays applied while
// the screens change. Without a ranker the search does nothing.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type ApiError,
  asApiError,
  type EpisodeRow,
  type MemoryRow,
} from "../api";
import type { MemoryScreen, View } from "../screens";
import type { Ranked, Ranker } from "./rank";
import { SearchBar } from "./SearchBar";
import {
  type Answer,
  countText,
  cycle,
  destOf,
  enter,
  kindOf,
  latest,
  opensList,
  type Pick,
  picked,
  results,
} from "./search";

/** The search as the memory list or the episode list takes it. */
export interface ListSearch<T> {
  ranked: Ranked<T>;
  /** The row picked from the bar; `n` counts the picks, so picking it again scrolls to it again. */
  hit: { id: number; n: number } | null;
  clear: () => void;
  retry: () => void;
}

/** The search as the graph view takes it. */
export interface GraphSearch {
  /** The memories to light, best first, and the query; null when nothing is lit. */
  lit: { query: string; ids: number[] } | null;
  pick: { id: number; n: number } | null;
  clear: () => void;
  /** The graph tells which memories it draws (null when it goes), since it lights only those. */
  drawn: (ids: ReadonlySet<number> | null) => void;
  /** Why the ranking for the graph view failed; null when it did not. */
  error: ApiError | null;
  retry: () => void;
}

export function useSearch(
  ranker: Ranker | null,
  view: View,
  screen: MemoryScreen,
  /** Opens a memory screen. */
  show: (screen: MemoryScreen) => void,
) {
  const dest = destOf(view, screen);
  const kind = kindOf(dest);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(0);
  const [mounted, setMounted] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [sel, setSel] = useState(0);
  const [pick, setPick] = useState<(Pick & { n: number }) | null>(null);
  const [drawn, setDrawn] = useState<ReadonlySet<number> | null>(null);
  const tickets = useRef(latest());
  const picks = useRef(0);
  // The bar's callbacks run after a pause in typing, so they read the screen open then.
  const now = useRef({ view, screen, show });
  now.current = { view, screen, show };

  // Ask for the ranking when the query or the kind of result changes. The results
  // shown stay until the answer comes, and an answer for an earlier request is dropped.
  const ask = useCallback(() => {
    const ticket = tickets.current.next();
    if (!ranker || !query) {
      setAnswer(null);
      return;
    }
    const got = (a: Answer) => {
      if (!tickets.current.isLatest(ticket)) return;
      setAnswer(a);
      setSel(0);
    };
    const failed = (e: unknown) =>
      got({ kind, ranked: { query, error: asApiError(e) } } as Answer);
    if (kind === "episodes")
      ranker
        .episodes(query)
        .then((rows) => got({ kind, ranked: { query, rows } }), failed);
    else
      ranker
        .memories(query)
        .then((rows) => got({ kind, ranked: { query, rows } }), failed);
  }, [ranker, query, kind]);
  useEffect(ask, [ask]);

  // A pick belongs to the screen it was made on.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the destination changes.
  useEffect(() => setPick(null), [dest]);

  const apply = useCallback((typed: string) => {
    const q = typed.trim();
    const { view, screen, show } = now.current;
    if (opensList(view, screen, q)) show("list");
    setQuery(q);
    setSel(0);
  }, []);
  const clear = useCallback(() => apply(""), [apply]);

  const openBar = useCallback(() => {
    if (!ranker) return;
    setMounted(true);
    setOpen(true);
    setOpened((n) => n + 1);
    setSel(0);
  }, [ranker]);

  useEffect(() => {
    if (!ranker) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "k")
        return;
      e.preventDefault();
      setMounted(true);
      setOpen((o) => !o);
      setSel(0);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [ranker]);

  // A press anywhere but the bar and the rail's search button closes the bar.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest("#fs,#nv-search"))
        setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const shown = results(dest, query ? answer : null, drawn);
  const hit = picked(pick, dest, shown);
  const hitAt = hit && pick ? { id: hit.id, n: pick.n } : null;
  const litKey = shown.graph ? `${shown.query}\n${shown.graph.join(",")}` : "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: litKey stands for shown.query and shown.graph.
  const lit = useMemo(
    () =>
      shown.graph && shown.query !== null
        ? { query: shown.query, ids: shown.graph }
        : null,
    [litKey],
  );

  const listed = <T,>(k: Answer["kind"], d: typeof dest) =>
    query && answer && answer.kind === k && dest === d
      ? (answer.ranked as Ranked<T>)
      : null;
  const memories = listed<MemoryRow>("memories", "list");
  const episodes = listed<EpisodeRow>("episodes", "eps");
  const graphRanked = listed<MemoryRow>("memories", "net");

  return {
    /** Opens the bar; undefined while there is no ranker. */
    open: ranker ? openBar : undefined,
    bar:
      ranker && mounted ? (
        <SearchBar
          open={open}
          opened={opened}
          query={query}
          count={
            query && answer && "error" in answer.ranked
              ? ""
              : countText(dest, query ? shown.n : null)
          }
          top={shown.top}
          sel={sel}
          onApply={apply}
          onEnter={(typed) => {
            const r = enter(typed, query, shown.query, sel, dest);
            if (r.apply !== null) apply(r.apply);
            if (r.pick) setPick({ ...r.pick, n: ++picks.current });
          }}
          onMove={(down) => setSel((s) => cycle(s, shown.top.length, down))}
          onPick={(index) => {
            if (shown.query !== null)
              setPick({ dest, query: shown.query, index, n: ++picks.current });
          }}
          onClose={() => setOpen(false)}
        />
      ) : null,
    list: memories
      ? ({
          ranked: memories,
          hit: hitAt,
          clear,
          retry: ask,
        } satisfies ListSearch<MemoryRow>)
      : null,
    episodes: episodes
      ? ({
          ranked: episodes,
          hit: hitAt,
          clear,
          retry: ask,
        } satisfies ListSearch<EpisodeRow>)
      : null,
    graph: ranker
      ? ({
          lit: dest === "net" && query ? lit : null,
          pick: dest === "net" ? hitAt : null,
          clear,
          drawn: setDrawn,
          error:
            graphRanked && "error" in graphRanked ? graphRanked.error : null,
          retry: ask,
        } satisfies GraphSearch)
      : null,
  };
}
