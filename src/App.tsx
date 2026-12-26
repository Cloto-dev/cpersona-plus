import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiGet, asApiError, type Overview as OverviewData } from "./api";
import { mountFlutedGallery } from "./background/flutedGallery";
import { Connections, filterCounts } from "./connections/Connections";
import { useConnections } from "./connections/status";
import { Entities } from "./entities/Entities";
import { fmt } from "./format";
import { Graph } from "./graph/Graph";
import { useHealth } from "./health/board";
import { Health } from "./health/Health";
import { History } from "./history/History";
import {
  ConnectionIcon,
  MemoryIcon,
  ProcessIcon,
  SearchIcon,
  SettingsIcon,
  SetupIcon,
} from "./icons";
import { Loading, Seen } from "./Loading";
import { Empty } from "./memory/Empty";
import { Episodes } from "./memory/Episodes";
import { List } from "./memory/List";
import { type Loaded, overviewLoader } from "./memory/loading";
import { Overview } from "./memory/Overview";
import { renewal } from "./memory/renew";
import { Unavailable, Ways } from "./memory/Unavailable";
import { MemoryPages } from "./memoryPage/MemoryPages";
import { useMemoryPages } from "./memoryPage/useMemoryPages";
import { never } from "./never";
import { inApp, onMac, overlaidTitleBar } from "./platform";
import { Processes } from "./process/Process";
import { Profiles } from "./profiles/Profiles";
import { isFilter, Remotes, shownPlace, useServers } from "./remotes/Remotes";
import {
  connectionEntries,
  listOf,
  ServerState,
  serverAt,
  serverPlace,
} from "./remotes/side";
import { SideList } from "./SideList";
import {
  type ConnectionPlace,
  labelOf,
  MEMORY_SCREENS,
  type MemoryScreen,
  SETTINGS_SECTIONS,
  type SettingsSection,
  type View,
} from "./screens";
import { ranker } from "./search/ranker";
import { useSearch } from "./search/useSearch";
import { Settings } from "./settings/Settings";
import { damaged, offered, stage, unfinished } from "./setup/machine";
import { Setup } from "./setup/Setup";
import { useSetup } from "./setup/useSetup";
import { setupName } from "./setup/view";
import { useShown } from "./useShown";

const readOverview = () =>
  apiGet<OverviewData>("overview").then(
    (data): Loaded => ({ state: "ready", data }),
    (e): Loaded => ({ state: "failed", error: asApiError(e) }),
  );

/** The side list's counts, by screen, from the overview. */
function sideCount(id: MemoryScreen, loaded: Loaded): React.ReactNode {
  if (loaded.state !== "ready") return null;
  const c = loaded.data.counts;
  if (id === "list")
    return (
      <span className="c" data-b="n">
        {fmt(c.memories)}
      </span>
    );
  const n =
    id === "episodes"
      ? c.episodes
      : id === "profiles"
        ? // the agents the profile screen lists, as its heading counts them
          loaded.data.agents.length
        : id === "entities"
          ? c.entities
          : null;
  return n === null ? null : <span className="c">{fmt(n)}</span>;
}

export default function App() {
  const [view, setView] = useState<View>("mem");
  const [memoryScreen, setMemoryScreen] = useState<MemoryScreen>("overview");
  // Counts the choices in the memory side list, as the shown screen can be chosen again.
  const [chosen, setChosen] = useState(0);
  const [section, setSection] = useState<SettingsSection>("general");
  const [connection, setConnection] = useState<ConnectionPlace>("all");
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  // While the window is closed nothing runs behind it, and when it opens again the
  // screens read again, as at launch: it may have been closed for days.
  const opened = useShown();
  const setup = useSetup(opened);
  // The setup's screens cover the app's, which then do not run behind them either.
  const shown = opened && !setup.state.open;
  const setupStage = stage(setup.state);
  const found = useConnections(shown && view === "conn", setupStage);
  const connectionCounts = filterCounts(found);
  const servers = useServers(shown && view === "conn");
  const place = shownPlace(connection, servers);
  // The agent the graph view's card sends to the profile screen.
  const [profileFocus, setProfileFocus] = useState<string | null>(null);
  const takeProfileFocus = useCallback(() => setProfileFocus(null), []);

  const [overview] = useState(() => {
    const ready = renewal(
      () => (inApp ? invoke("service_renew") : Promise.resolve(false)),
      () => overview.load(),
    );
    const overview = overviewLoader(
      () => ready().then(readOverview),
      setLoaded,
    );
    return overview;
  });
  const { known: health, board: healthBoard } = useHealth();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `setupStage` only has it read again, as the setup starts the service
  useEffect(() => {
    if (!shown) return;
    overview.load();
    return () => {
      overview.drop();
      healthBoard.drop();
    };
  }, [shown, setupStage, overview, healthBoard]);

  // Coming back to the memory screens, from another one or from an AI app, is a use of the
  // store; that they are open is none, so nothing is read by a clock.
  const looking = shown && view === "mem";
  useEffect(() => {
    if (!looking) return;
    overview.again();
    window.addEventListener("focus", overview.again);
    return () => window.removeEventListener("focus", overview.again);
  }, [looking, overview]);

  const showMemory = useCallback((screen: MemoryScreen) => {
    setView("mem");
    setMemoryScreen(screen);
  }, []);
  const showSettings = (to: SettingsSection) => {
    setView("set");
    setSection(to);
  };
  const placeOf = (screen: MemoryScreen) => `${screen} ${chosen}`;
  const pages = useMemoryPages(view === "mem" ? placeOf(memoryScreen) : view);
  const search = useSearch(
    shown ? ranker : null,
    loaded.state === "ready" ? loaded.data : null,
    view,
    memoryScreen,
    showMemory,
    pages.drop,
  );

  const needed = unfinished(setup.state);
  const ways = {
    needed,
    damaged: damaged(setup.state),
    stage: setupStage,
    setup: () => setup.send({ type: "enter" }),
    connections: () => setView("conn"),
  };
  const connectionCount = (of: ConnectionPlace) => {
    if (isFilter(of))
      return (
        connectionCounts && <span className="c">{connectionCounts[of]}</span>
      );
    const server = serverAt(of, servers);
    return server && <ServerState server={server} />;
  };
  const main = () => {
    switch (view) {
      case "set":
        return (
          <Settings
            section={section}
            shown={shown}
            unset={needed}
            onStore={() => setup.send({ type: "again" })}
          />
        );
      // The process screen draws its own side list and main pane.
      case "proc":
        return null;
      case "conn":
        return isFilter(place) ? (
          <Connections
            found={found}
            filter={place}
            damaged={damaged(setup.state)}
            onStore={() => setup.send({ type: "again" })}
            onSetup={ways.setup}
            servers={listOf(servers)}
            onServer={(id) => setConnection(serverPlace(id))}
          />
        ) : (
          <Remotes
            place={place}
            list={servers}
            found={found}
            onPlace={setConnection}
            onMemory={() => showMemory("overview")}
          />
        );
      case "mem":
        return memory();
      default:
        return never(view);
    }
  };
  const memory = () => {
    if (loaded.state === "loading")
      return (
        <Loading
          title={labelOf(MEMORY_SCREENS, memoryScreen)}
          what="記憶の概要を読み込み中…"
        />
      );
    const state = (
      <Health
        known={health}
        board={healthBoard}
        onProcess={() => setView("proc")}
      />
    );
    // A service that answers and cannot read the store's memories is what the store's state
    // is to be looked at for, so that screen goes without them.
    if (loaded.state === "failed")
      return memoryScreen === "health" &&
        loaded.error.kind !== "unreachable" ? (
        state
      ) : (
        <Unavailable error={loaded.error} onRetry={overview.load} />
      );
    const { data } = loaded;
    const empty = <Empty onConnect={() => setView("conn")} />;
    const any = data.counts.memories > 0;
    switch (memoryScreen) {
      case "overview":
        return any ? <Overview data={data} onOpen={pages.open} /> : empty;
      case "list":
        return <List search={search.list} onOpen={pages.open} />;
      // As in the prototype, with no memory the episodes screen is the empty screen.
      case "episodes":
        return any ? (
          <Episodes search={search.episodes} onOpen={pages.openEpisode} />
        ) : (
          empty
        );
      case "profiles":
        return any ? (
          <Profiles
            agents={data.agents}
            focus={profileFocus}
            onFocusTaken={takeProfileFocus}
          />
        ) : (
          empty
        );
      case "entities":
        return <Entities onConnect={() => setView("conn")} />;
      case "network":
        return any ? (
          <Graph
            store={data.db}
            onProfile={(agent) => {
              setProfileFocus(agent);
              setMemoryScreen("profiles");
            }}
            search={search.graph}
            onOpen={pages.open}
            centre={pages.onGraph}
            onCentred={pages.shownOnGraph}
          />
        ) : (
          empty
        );
      case "health":
        return state;
      case "history":
        return (
          <History
            agents={data.agents.map((a) => a.id)}
            chosen={chosen}
            // A browser's settings have nothing to change there.
            onRecording={inApp ? () => showSettings("cpersona") : undefined}
          />
        );
      default:
        return never(memoryScreen);
    }
  };

  return (
    <section
      id="win"
      aria-label="CPersona+"
      data-titlebar={overlaidTitleBar ? undefined : "system"}
    >
      {overlaidTitleBar && (
        <div className="tb light" data-tauri-drag-region>
          <span data-tauri-drag-region />
          <span data-tauri-drag-region>CPersona+</span>
          <span data-tauri-drag-region />
        </div>
      )}
      {shown && <WindowBackground />}
      <div id="wb">
        {opened && setup.state.open && <Setup {...setup} />}
        <div className="ap" hidden={setup.state.open}>
          <nav className="nv" aria-label="表示">
            <button
              type="button"
              id="nv-search"
              className="srch"
              title={
                search.refused
                  ? "実行中のCPersonaのバージョンが古いため、検索を使用できません。"
                  : `検索(${onMac ? "⌘K" : "Ctrl+K"})`
              }
              aria-keyshortcuts="Meta+K Control+K"
              disabled={!search.open}
              onClick={search.open}
            >
              <SearchIcon />
              <span>検索</span>
            </button>
            <span className="srch-sep" aria-hidden="true" />
            <RailButton
              id="mem"
              label="記憶"
              current={view}
              onSelect={setView}
              icon={<MemoryIcon />}
            />
            <RailButton
              id="conn"
              label="接続"
              title="AIアプリとの接続"
              current={view}
              onSelect={setView}
              icon={<ConnectionIcon />}
            />
            <RailButton
              id="proc"
              label="プロセス"
              current={view}
              onSelect={setView}
              icon={<ProcessIcon />}
            />
            <div className="sp" />
            {offered(setup.state) && (
              <button
                type="button"
                id="nv-setup"
                title={setupName(setup.state)}
                onClick={() => setup.send({ type: "enter" })}
              >
                <SetupIcon />
                <span>{setupName(setup.state)}</span>
              </button>
            )}
            <RailButton
              id="set"
              label="設定"
              current={view}
              onSelect={setView}
              icon={<SettingsIcon />}
            />
          </nav>
          {view === "mem" && (
            <SideList
              entries={MEMORY_SCREENS}
              prefix="msub"
              current={memoryScreen}
              onSelect={(screen) => {
                setMemoryScreen(screen);
                setChosen((n) => n + 1);
              }}
              count={(screen) => sideCount(screen, loaded)}
            />
          )}
          {view === "conn" && (
            <SideList
              entries={connectionEntries(servers)}
              prefix="cf"
              current={place}
              onSelect={setConnection}
              count={connectionCount}
            />
          )}
          {shown && view === "proc" && (
            <Processes
              own={{ ...ways, outdated: setup.state.outdated }}
              onSetup={ways.setup}
              onConnections={ways.connections}
              onModel={() => showSettings("model")}
            />
          )}
          {view === "set" && (
            <SideList
              entries={SETTINGS_SECTIONS}
              prefix="sec"
              current={section}
              onSelect={setSection}
            />
          )}
          <Seen value={shown}>
            <Ways value={ways}>
              {/* The process screen is the one that brings its own main pane. */}
              {view !== "proc" && (
                <MemoryPages
                  of={pages}
                  ready={loaded.state === "ready"}
                  screen={memoryScreen}
                  searched={(search.list ?? search.episodes) !== null}
                  escapes={search.opened}
                  onGraph={(id) => {
                    pages.toGraph(placeOf("network"), id);
                    setMemoryScreen("network");
                  }}
                >
                  {main()}
                </MemoryPages>
              )}
            </Ways>
          </Seen>
        </div>
      </div>
      {search.bar}
    </section>
  );
}

function RailButton(props: {
  id: View;
  label: string;
  title?: string;
  current: View;
  onSelect: (v: View) => void;
  icon: React.ReactNode;
}) {
  const isCurrent = props.current === props.id;
  return (
    <button
      type="button"
      id={`nv-${props.id}`}
      title={props.title ?? props.label}
      aria-current={isCurrent ? "page" : undefined}
      onClick={() => props.onSelect(props.id)}
    >
      {isCurrent && <span className="pill" />}
      {props.icon}
      <span>{props.label}</span>
    </button>
  );
}

// The prototype reads the appearance from the text colour the page ended up
// with, so the background follows whatever decided light or dark.
function isDark(): boolean {
  const m = getComputedStyle(document.body).color.match(/\d+/g);
  return !!m && +m[0] + +m[1] + +m[2] > 380;
}

// The faint fluted background behind the side list. It is stronger in light
// mode (opacity 1) than in dark mode (0.5), as in the prototype.
function WindowBackground() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const background = mountFlutedGallery(el, {
      dark: isDark(),
      reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
      follow: false,
      strength: 1,
    });
    el.firstElementChild?.setAttribute("data-nbg", "1");
    const apply = () => {
      const dark = isDark();
      background.setDark(dark);
      document.documentElement.style.setProperty("--wbgo", dark ? "0.5" : "1");
    };
    apply();
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => requestAnimationFrame(apply);
    scheme.addEventListener("change", onChange);
    return () => {
      scheme.removeEventListener("change", onChange);
      background.destroy();
    };
  }, []);
  return <div id="wbg" aria-hidden="true" ref={ref} />;
}
