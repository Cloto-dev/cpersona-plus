// The graph view: the store's agents and memories as a network, drawn by the design
// prototype's own code (graphView.js) from what /api/v1/graph answers. While a search
// is applied it lights the search's hits; when the ranking fails it shows why, as the
// memory list does, and draws the graph again once the ranking is asked for again.
import { useCallback, useEffect, useRef, useState } from "react";
import { useDark } from "../agentMark";
import { type ApiError, apiGet, asApiError, type MemoryPage } from "../api";
import { Unavailable } from "../memory/Unavailable";
import type { GraphSearch } from "../search/useSearch";
import {
  drawnMemories,
  type MemoryTexts,
  type Network,
  readTexts,
} from "./data";
import { type MountedGraph, mountGraph } from "./graphView";
import "./graph.css";

type Loaded =
  | { state: "loading" }
  | { state: "ready"; network: Network; texts: MemoryTexts }
  | { state: "failed"; error: ApiError };

async function loadGraph() {
  const network = await apiGet<Network>("graph");
  const texts = await readTexts(drawnMemories(network), (offset, limit) =>
    apiGet<MemoryPage>("memories", {
      offset: String(offset),
      limit: String(limit),
    }),
  );
  return { network, texts };
}

export function Graph({
  store,
  onProfile,
  search = null,
}: {
  /** The store's path: the layout is kept per store. */
  store: string;
  onProfile: (agent: string) => void;
  search?: GraphSearch | null;
}) {
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const load = useCallback(() => {
    setLoaded({ state: "loading" });
    loadGraph().then(
      (data) => setLoaded({ state: "ready", ...data }),
      (e) => setLoaded({ state: "failed", error: asApiError(e) }),
    );
  }, []);
  useEffect(load, [load]);

  const dark = useDark();
  const pane = useRef<HTMLDivElement>(null);
  const profile = useRef(onProfile);
  profile.current = onProfile;
  const clear = useRef(search?.clear);
  clear.current = search?.clear;
  const [graph, setGraph] = useState<MountedGraph | null>(null);
  const rankError = search?.error ?? null;
  // The failure takes the graph's place, so the graph goes and is drawn again after it.
  const failed = rankError !== null;
  useEffect(() => {
    if (failed || loaded.state !== "ready" || !pane.current) return;
    const graph = mountGraph(pane.current, loaded.network, loaded.texts, {
      layoutKey: `cpp.layout:${store}`,
      onProfile: (agent) => profile.current(agent),
      onClear: () => clear.current?.(),
    });
    setGraph(graph);
    return () => {
      setGraph(null);
      graph.destroy();
    };
  }, [loaded, store, failed]);

  // The search lights only the memories drawn, so it is told which those are.
  const drawn = search?.drawn;
  useEffect(() => {
    if (!drawn || loaded.state !== "ready") return;
    drawn(drawnMemories(loaded.network));
    return () => drawn(null);
  }, [drawn, loaded]);

  const lit = search?.lit ?? null;
  // The graph last searched, so a graph never searched is left as it was drawn.
  const searched = useRef<MountedGraph | null>(null);
  useEffect(() => {
    if (!graph || failed) return;
    if (lit) graph.search(lit.ids, lit.query, lit.notes);
    else if (searched.current === graph) graph.search([], "");
    searched.current = lit ? graph : null;
  }, [graph, lit, failed]);

  const pickId = search?.pick?.id;
  const pickN = search?.pick?.n;
  // biome-ignore lint/correctness/useExhaustiveDependencies: pickN counts the picks, so a memory picked again is chosen again.
  useEffect(() => {
    if (graph && !failed && pickId != null) graph.pick(pickId);
  }, [graph, pickId, pickN, failed]);

  if (loaded.state === "failed")
    return <Unavailable error={loaded.error} onRetry={load} />;
  if (rankError)
    return (
      <Unavailable
        error={rankError}
        onRetry={() => search?.retry()}
        onClear={search?.clear}
      />
    );
  return (
    <main data-net="">
      <div
        className="nd-pane"
        data-theme={dark ? "dark" : "light"}
        ref={pane}
      />
    </main>
  );
}
