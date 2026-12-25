// Which memories, or which episode, are open as pages, over the screen they were opened
// from. They belong to that screen: with another one, or with the same one chosen again,
// none is open.
import { useCallback, useState } from "react";
import type { Kind } from "./data";

/** Finds what has the keyboard again when a page closes: the row it was opened from. */
export type Origin = () => HTMLElement | null;
export type OpenRecord = (id: number, from: Origin) => void;

export interface OpenedPage {
  kind: Kind;
  id: number;
  /** Tells apart two pages of one record. */
  n: number;
  from: Origin;
}

interface State {
  /** The screen all of it belongs to. */
  at: string;
  /** The last one is shown; each other one is under the next. */
  pages: OpenedPage[];
  /** What the page closed last was opened from. */
  origin: Origin | null;
  /** The memory the graph is to show in its middle, once it is drawn. */
  onGraph: { id: number } | null;
}

export interface MemoryPages extends Omit<State, "at"> {
  /** Opens a memory from the screen. */
  open: OpenRecord;
  /** Opens an episode from the screen. */
  openEpisode: OpenRecord;
  /** Opens a memory from the page shown, which stays under it. */
  next: OpenRecord;
  /** Goes back by one page. */
  back: () => void;
  /** Goes back to the screen. */
  leave: () => void;
  /** Closes the pages for something that has the keyboard and keeps it. */
  drop: () => void;
  /** Has the graph, the screen `at`, show a memory. */
  toGraph: (at: string, id: number) => void;
  /** The graph has done so. */
  shownOnGraph: () => void;
}

const nothingAt = (at: string): State => ({
  at,
  pages: [],
  origin: null,
  onGraph: null,
});
let count = 0;

export function useMemoryPages(at: string): MemoryPages {
  const [kept, setState] = useState(() => nothingAt(at));
  const state = kept.at === at ? kept : nothingAt(at);
  if (state !== kept) setState(state);

  const open = useCallback<OpenRecord>((id, from) => {
    const page: OpenedPage = { kind: "memory", id, n: ++count, from };
    setState((s) => ({ ...s, pages: [page], origin: null }));
  }, []);
  const openEpisode = useCallback<OpenRecord>((id, from) => {
    const page: OpenedPage = { kind: "episode", id, n: ++count, from };
    setState((s) => ({ ...s, pages: [page], origin: null }));
  }, []);
  const next = useCallback<OpenRecord>((id, from) => {
    const page: OpenedPage = { kind: "memory", id, n: ++count, from };
    setState((s) => ({ ...s, pages: [...s.pages, page], origin: null }));
  }, []);
  /** Closes the pages from the `first` on. */
  const close = useCallback(
    (first: (pages: OpenedPage[]) => number) =>
      setState((s) => {
        const to = first(s.pages);
        const closed = s.pages[to];
        return closed
          ? { ...s, pages: s.pages.slice(0, to), origin: closed.from }
          : s;
      }),
    [],
  );
  const back = useCallback(() => close((pages) => pages.length - 1), [close]);
  const leave = useCallback(() => close(() => 0), [close]);
  const drop = useCallback(
    () => setState((s) => (s.pages.length || s.onGraph ? nothingAt(s.at) : s)),
    [],
  );
  const toGraph = useCallback(
    (at: string, id: number) => setState({ ...nothingAt(at), onGraph: { id } }),
    [],
  );
  const shownOnGraph = useCallback(
    () => setState((s) => ({ ...s, onGraph: null })),
    [],
  );
  const { pages, origin, onGraph } = state;
  const opens = { open, openEpisode, next };
  const does = { ...opens, back, leave, drop, toGraph, shownOnGraph };
  return { pages, origin, onGraph, ...does };
}
