// The graph view: the store's agents and memories as a network, drawn by the design
// prototype's own code (graphView.js) from what /api/v1/graph answers. While a search
// is applied it lights the search's hits; when the ranking fails it shows why, as the
// memory list does, and draws the graph again once the ranking is asked for again.
import { useEffect, useRef, useState } from "react";
import { useDark } from "../agentMark";
import { type ApiError, asApiError } from "../api";
import { Loading } from "../Loading";
import { Unavailable } from "../memory/Unavailable";
import type { OpenRecord } from "../memoryPage/useMemoryPages";
import { again, Nothing } from "../Nothing";
import { focusOn } from "../passFocus";
import type { GraphSearch } from "../search/useSearch";
import { readShown } from "../source";
import { W } from "../words";
import {
  drawnMemories,
  type MemoryTexts,
  type Network,
  readGraph,
} from "./data";
import { type MountedGraph, mountGraph } from "./graphView";
import { layoutKey } from "./layout";
import { readLimit } from "./limit";
import "./graph.css";

type Loaded =
  | { state: "loading" }
  | { state: "ready"; network: Network }
  | { state: "failed"; error: ApiError };

export function Graph({
  store,
  onProfile,
  search = null,
  onOpen,
  centre,
  onCentred,
}: {
  /** What tells the store from every other: the layout is kept per store. */
  store: string;
  onProfile: (agent: string) => void;
  search?: GraphSearch | null;
  onOpen: OpenRecord;
  /** The memory to show in the middle, once there is a graph to show it in. */
  centre: { id: number } | null;
  onCentred: () => void;
}) {
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  // The texts take many pages to read, so the network is drawn without them first. null
  // when they could not be read, which takes nothing from the graph but them.
  const [texts, setTexts] = useState<MemoryTexts | null | undefined>();
  const [asked, setAsked] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `asked` counts the retries
  useEffect(
    () =>
      readGraph(readShown, {
        begins: () => {
          setLoaded({ state: "loading" });
          setTexts(undefined);
        },
        network: (network) => setLoaded({ state: "ready", network }),
        texts: setTexts,
        failed: (e) => setLoaded({ state: "failed", error: asApiError(e) }),
      }),
    [asked],
  );

  const dark = useDark();
  const pane = useRef<HTMLDivElement>(null);
  const profile = useRef(onProfile);
  profile.current = onProfile;
  const open = useRef(onOpen);
  open.current = onOpen;
  const clear = useRef(search?.clear);
  clear.current = search?.clear;
  const [graph, setGraph] = useState<MountedGraph | null>(null);
  const rankError = search?.error ?? null;
  // The failure takes the graph's place, so the graph goes and is drawn again after it.
  const failed = rankError !== null;
  useEffect(() => {
    if (failed || loaded.state !== "ready" || !pane.current) return;
    const graph = mountGraph(pane.current, loaded.network, {
      layoutKey: layoutKey(store),
      cap: readLimit(),
      onProfile: (agent) => profile.current(agent),
      onOpen: (id, from) => open.current(id, from),
      onClear: () => clear.current?.(),
    });
    setGraph(graph);
    return () => {
      setGraph(null);
      graph.destroy();
    };
  }, [loaded, store, failed]);

  useEffect(() => {
    if (graph && texts !== undefined) graph.tell(texts);
  }, [graph, texts]);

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
  // The query whose results were still to come as a memory was shown in the middle. As
  // they come they do not take the user away from the memory; it is only for that once, as
  // the query can be applied anew.
  const stays = useRef<{ graph: MountedGraph; query: string } | null>(null);
  const query = search?.query ?? "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: forgets the query as another is applied
  useEffect(
    () => () => {
      stays.current = null;
    },
    [query],
  );
  useEffect(() => {
    if (!graph || failed) return;
    const { current: at } = stays;
    const stay = at?.graph === graph && at.query === lit?.query;
    if (stay) stays.current = null;
    if (lit) graph.search(lit.ids, lit.query, lit.notes, stay);
    else if (searched.current === graph) graph.search([], "");
    searched.current = lit ? graph : null;
  }, [graph, lit, failed]);

  const pickId = search?.pick?.id;
  const pickN = search?.pick?.n;
  // biome-ignore lint/correctness/useExhaustiveDependencies: pickN counts the picks, so a memory picked again is chosen again.
  useEffect(() => {
    if (graph && !failed && pickId != null) graph.pick(pickId);
  }, [graph, pickId, pickN, failed]);

  const litQuery = lit?.query;
  // After the search, which else would move the view to its results.
  useEffect(() => {
    if (!graph || !centre) return;
    stays.current = litQuery === query ? null : { graph, query };
    graph.centre(centre.id);
    onCentred();
    // The button that asked for it is gone. Something else can have the keyboard by now.
    const on = document.activeElement;
    if (on?.isConnected && on !== document.body) return;
    const card = pane.current?.querySelector<HTMLElement>("[data-mnact=open]");
    const to = card ?? pane.current?.parentElement;
    if (to) focusOn(to);
  }, [graph, centre, onCentred, query, litQuery]);

  if (loaded.state === "failed")
    return (
      <Unavailable
        error={loaded.error}
        onRetry={() => setAsked((n) => n + 1)}
      />
    );
  if (rankError)
    return (
      <Unavailable
        error={rankError}
        onRetry={() => search?.retry()}
        onClear={search?.clear}
      />
    );
  if (loaded.state === "loading")
    return <Loading title={W.shell.screens.network} what={W.graph.loading} />;
  if (!loaded.network.nodes.length)
    return (
      <main>
        <h1>{W.shell.screens.network}</h1>
        <div className="box">
          <Nothing
            line={W.graph.nothing}
            help={again("b-graph-again", () => setAsked((n) => n + 1))}
          />
        </div>
      </main>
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
