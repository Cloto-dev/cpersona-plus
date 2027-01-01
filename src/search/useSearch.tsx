// One search for the whole window, as in the design prototype: the bar opens from the
// rail's search button or Cmd/Ctrl+K, and the results go to the screen that is open.
// The memory list and the episode list show the ranking, the graph view lights the
// hits, and any other screen opens the memory list. The query stays applied while
// the screens change. While the running service does not rank searches as a recall
// does, or it is not known whether it does, there is no search.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ApiError, EpisodeRow, MemoryRow } from "../api";
import type { MemoryScreen, View } from "../screens";
import { asker, type Held, NOTHING } from "./asker";
import type { Ranked, Ranker } from "./rank";
import { SearchBar } from "./SearchBar";
import {
  type Answer,
  barText,
  cycle,
  destOf,
  enter,
  kindOf,
  opensList,
  type Pick,
  picked,
  results,
} from "./search";

/** The search as the memory list or the episode list takes it. */
export interface ListSearch<T> {
  /** The query applied. */
  query: string;
  /** What is held for it, or for the query before while its answer is on its way;
   * null until the first answer comes. */
  ranked: Ranked<T> | null;
  /** The row picked from the bar; `n` counts the picks, so picking it again scrolls to it again. */
  hit: { id: number; n: number } | null;
  clear: () => void;
  retry: () => void;
}

/** The search as the graph view takes it. */
export interface GraphSearch {
  /** The memories to light, best first, and the query; null when nothing is lit. */
  lit: { query: string; ids: number[]; notes: string[] } | null;
  pick: { id: number; n: number } | null;
  /** The query applied, also before its results are lit; empty when there is none. */
  query: string;
  clear: () => void;
  /** The graph tells which memories it draws (null when it goes), since it lights only those. */
  drawn: (ids: ReadonlySet<number> | null) => void;
  /** Why the ranking for the graph view failed; null when it did not. */
  error: ApiError | null;
  retry: () => void;
}

export function useSearch(
  /** That of the store that is shown, for as long as it is; null while the window is
   * closed. */
  ranker: Ranker | null,
  /** The store's overview, a new one each time it is read; null until the service
   * has answered. */
  service: object | null,
  view: View,
  screen: MemoryScreen,
  /** Opens a memory screen. */
  show: (screen: MemoryScreen) => void,
  /** The bar changes what the memory screen that is open shows, so nothing is to be over
   * it. */
  uncover: () => void = () => {},
) {
  const dest = destOf(view, screen);
  const kind = kindOf(dest);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(0);
  const [mounted, setMounted] = useState(false);
  const [learned, setLearned] = useState<{
    service: object;
    ranks: boolean | null;
  } | null>(null);
  const [held, setHeld] = useState<Held>(NOTHING);
  const [sel, setSel] = useState(0);
  const [pick, setPick] = useState<(Pick & { n: number }) | null>(null);
  const [drawn, setDrawn] = useState<ReadonlySet<number> | null>(null);
  const picks = useRef(0);
  // Another ranker is of another store: what was typed for the one before is no question to it.
  const [of, setOf] = useState(ranker);
  if (ranker && ranker !== of) {
    setOf(ranker);
    setQuery("");
    setOpen(false);
  }
  // The bar's callbacks run after a pause in typing, so they read the screen open then.
  const now = useRef({ view, screen, show, uncover, query, retry: () => {} });

  // Whether the running service ranks searches: undefined until it has said, null when
  // it could not be told. What was learned is forgotten once the window has been closed or
  // the service could not be read, as another service, or none, may be there. With an
  // overview that was only read again it holds until it is learned anew.
  if (!service && learned) setLearned(null);
  const ranks = service && learned ? learned.ranks : undefined;
  const settled = learned?.service === service;
  const able = ranks === true;
  const learn = useCallback(
    (ranks: boolean | null) => {
      if (!service) return;
      setLearned({ service, ranks });
      if (ranks) return;
      // Nothing answers the query, so it does not stay applied unseen.
      setQuery("");
      setOpen(false);
    },
    [service],
  );

  // A service that does not rank may be replaced by one that does while the window is
  // open, so it is asked again as a memory screen opens; the other views leave an idle
  // service idle. One that does tells by its answers when it no longer does.
  const place = view === "mem" ? screen : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: asks when the service or the memory screen changes, not when an answer comes.
  useEffect(() => {
    if (!ranker || !service) return;
    if (settled && (able || (ranks !== undefined && !place))) return;
    let current = true;
    ranker.ranks().then((r) => {
      if (current) learn(r ?? ranks ?? null);
    });
    return () => {
      current = false;
    };
  }, [ranker, service, place]);

  const asks = useMemo(
    () =>
      ranker && able
        ? asker(
            ranker,
            (held) => {
              setHeld(held);
              setSel(0);
            },
            () => learn(false),
          )
        : null,
    [ranker, able, learn],
  );
  useEffect(() => () => asks?.want("", "memories"), [asks]);

  // The ranking is needed where the results are shown: on a screen that shows them,
  // and in the bar.
  const needed =
    open || (view === "mem" && dest !== "list") || place === "list";
  useEffect(() => {
    if (needed) asks?.want(query, kind);
  }, [asks, needed, query, kind]);
  const retry = useCallback(() => asks?.want(query, kind), [asks, query, kind]);
  now.current = { view, screen, show, uncover, query, retry };

  // A pick belongs to the screen it was made on.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the destination changes.
  useEffect(() => setPick(null), [dest]);

  /** Uncovers the screen the results for `q` go to, and opens the memory list when they go
   * there and it is not open. With no query before or now, nothing changes there. */
  const reveal = useCallback((q: string) => {
    const { view, screen, show, uncover, query } = now.current;
    if (q || query) uncover();
    if (opensList(view, screen, q)) show("list");
  }, []);
  const apply = useCallback(
    (typed: string) => {
      const q = typed.trim();
      reveal(q);
      setSel(0);
      if (q === now.current.query) {
        now.current.retry();
        return;
      }
      setQuery(q);
      // A pick waits for the results of its own query only.
      setPick(null);
    },
    [reveal],
  );
  const clear = useCallback(() => apply(""), [apply]);

  const openBar = useCallback(() => {
    setMounted(true);
    setOpen(true);
    setOpened((n) => n + 1);
    setSel(0);
  }, []);

  useEffect(() => {
    if (!asks) return;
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
  }, [asks]);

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

  const answer = asks && query ? held[kind] : null;
  const shown = results(dest, answer, drawn);
  const hit = picked(pick, dest, shown);
  const hitAt = hit && pick ? { id: hit.id, n: pick.n } : null;
  const litKey = shown.graph
    ? [shown.query, shown.graph.join(","), ...shown.notes].join("\n")
    : "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: litKey stands for shown.query, shown.graph and shown.notes.
  const lit = useMemo(
    () =>
      shown.graph && shown.query !== null
        ? { query: shown.query, ids: shown.graph, notes: shown.notes }
        : null,
    [litKey],
  );

  /** The search as the list for `d` takes it, while it is open and a query applied. A
   * query applied before the window was closed is on its way while the service is asked. */
  const listed = <T,>(d: "list" | "eps"): ListSearch<T> | null =>
    ranker && service && query && dest === d
      ? {
          query,
          ranked: ((answer as Answer | null)?.ranked ??
            null) as Ranked<T> | null,
          hit: hitAt,
          clear,
          retry,
        }
      : null;

  return {
    /** Opens the bar; undefined while there is no search. */
    open: asks ? openBar : undefined,
    /** Whether the bar is open. */
    opened: open,
    /** Whether the running service is known not to rank searches. */
    refused: ranks === false,
    bar:
      asks && mounted ? (
        <SearchBar
          open={open}
          opened={opened}
          query={query}
          count={barText(dest, query, answer, shown.n)}
          top={shown.top}
          sel={sel}
          onApply={apply}
          onEnter={(typed) => {
            const r = enter(typed, query, shown.query, sel, dest);
            if (r.apply !== null) apply(r.apply);
            else {
              reveal(query);
              retry();
            }
            if (r.pick) setPick({ ...r.pick, n: ++picks.current });
          }}
          onMove={(down) => setSel((s) => cycle(s, shown.top.length, down))}
          onPick={(index) => {
            if (shown.query === null) return;
            reveal(shown.query);
            setPick({ dest, query: shown.query, index, n: ++picks.current });
          }}
          onClose={() => setOpen(false)}
        />
      ) : null,
    list: listed<MemoryRow>("list"),
    episodes: listed<EpisodeRow>("eps"),
    graph: asks
      ? ({
          lit: dest === "net" && query ? lit : null,
          pick: dest === "net" ? hitAt : null,
          query,
          clear,
          drawn: setDrawn,
          error:
            dest === "net" && answer && "error" in answer.ranked
              ? answer.ranked.error
              : null,
          retry,
        } satisfies GraphSearch)
      : null,
  };
}
