import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Overview as OverviewData } from "./api";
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
import type { Loaded } from "./memory/loading";
import { Overview } from "./memory/Overview";
import { useOfSource } from "./memory/ofSource";
import { overviewOf } from "./memory/overviewOf";
import { FromServer, SourceFrame, useRegistered } from "./memory/Source";
import { Unavailable, Ways } from "./memory/Unavailable";
import { MemoryPages } from "./memoryPage/MemoryPages";
import { useMemoryPages } from "./memoryPage/useMemoryPages";
import { never } from "./never";
import { inApp, onMac, overlaidTitleBar } from "./platform";
import { Processes } from "./process/Process";
import { Profiles } from "./profiles/Profiles";
import { unreadOf } from "./remotes/known";
import { isFilter, Remotes, shownPlace, useServers } from "./remotes/Remotes";
import {
  connectionEntries,
  listOf,
  ServerState,
  serverAt,
  serverPlace,
} from "./remotes/side";
import { VIEWING } from "./remotes/viewingWords";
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
import { rankerOf } from "./search/ranker";
import { useSearch } from "./search/useSearch";
import { Settings } from "./settings/Settings";
import {
  damaged,
  due,
  finished,
  holds,
  offered,
  stage,
  unfinished,
} from "./setup/machine";
import { Setup } from "./setup/Setup";
import { useSetup } from "./setup/useSetup";
import { setupName } from "./setup/view";
import { sourceKey, useSource } from "./source";
import { tellSetup } from "./update/commands";
import { NotDone } from "./update/Update";
import { UpdateOf, useUpdates } from "./update/useUpdate";
import { versionOf } from "./update/view";
import { useShown } from "./useShown";
import { W } from "./words";
import { WriterProvider } from "./writing/Writer";

const LOADING: Loaded = { state: "loading" };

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

/** Those a memory can be written for, the one with the most memories first. */
const agentsOf = (of: OverviewData | null) =>
  (of?.agents ?? []).map((a) => a.id).filter(Boolean);

/** `first` is where the window begins. */
export default function App({ first = "mem" }: { first?: View }) {
  const [view, setView] = useState<View>(first);
  const [memoryScreen, setMemoryScreen] = useState<MemoryScreen>("overview");
  // Counts the choices in the memory side list, as the shown screen can be chosen again.
  const [chosen, setChosen] = useState(0);
  const [section, setSection] = useState<SettingsSection>("general");
  const [connection, setConnection] = useState<ConnectionPlace>("all");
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
  // Whose memories the memory screens and the search show. The other screens are of this
  // computer.
  const source = useSource();
  useRegistered(source, servers);
  const remote = source.kind === "remote";
  // The agent the graph view's card sends to the profile screen.
  const [profileFocus, setProfileFocus] = useState<string | null>(null);
  const takeProfileFocus = useCallback(() => setProfileFocus(null), []);

  const { made: overview, known: loaded } = useOfSource(
    source,
    LOADING,
    overviewOf,
  );
  const { known: health, board: healthBoard } = useHealth(source);
  // The store that answers can become another one, where none was chosen. The memory screens
  // are made anew for each store: what is on them is told by numbers that are its own, and
  // goes by them to the store that is shown when it is written to.
  // The first one takes no other's place.
  const [stores, setStores] = useState<{ first: string; now: string }>();
  if (loaded.state === "ready" && loaded.data.db !== stores?.now) {
    const now = loaded.data.db;
    setStores({ first: stores?.first ?? now, now });
  }
  const other = stores?.now === stores?.first ? "" : stores?.now;
  const whose = `${sourceKey(source)} ${other}`;
  // The setup starts this computer's service, whose memories are then read again.
  const started = remote ? null : setupStage;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `started` only has it read again
  useEffect(() => {
    if (!shown) return;
    overview.load();
    return () => {
      overview.drop();
      healthBoard.drop();
    };
  }, [shown, started, overview, healthBoard]);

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
  /** Opens the connections screen, for the registered server `id` where one is given. */
  const openRemote = (id: string | null) => {
    setView("conn");
    if (id !== null) setConnection(serverPlace(id));
  };
  const showSettings = (to: SettingsSection) => {
    setView("set");
    setSection(to);
  };
  /** Agrees to the newer version of the app where one is offered, and shows what comes of it.
   *  Nothing of that would show behind the setup's screens. So those are left first, as by
   *  their own button, and the user agrees at the offer. */
  const toUpdate = () => {
    const { open, run } = setup.state;
    if (open) setup.send({ type: run && finished(run) ? "finish" : "leave" });
    else update?.press();
    showSettings("update");
  };
  const update = useUpdates(toUpdate);
  const newer = update?.now ? versionOf(update.now.stage) : null;
  // One button stands for all that can be updated. A setup that goes on is what the app's own
  // update waits for, and has no other way back to it.
  const showsNewer =
    newer !== null && !(offered(setup.state) && due(setup.state.run));
  // The app's process knows of a setup only while one of its programs runs.
  const held = holds(setup.state);
  useEffect(() => {
    if (inApp) tellSetup(held);
  }, [held]);
  // The update of the app is gone on with by that of CPersona, where there is something to it.
  const wentIn = update?.after?.went_in === true;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `send` is another one each time
  useEffect(() => {
    if (wentIn) setup.send({ type: "updated" });
  }, [wentIn]);
  // That it did not go in is said until the user goes to another view, and in the settings.
  const [told, setTold] = useState(false);
  const notDone = update?.after && !update.after.went_in && update.after.to;
  if (notDone && view !== "mem" && !told) setTold(true);
  const placeOf = (screen: MemoryScreen) => `${whose} ${screen} ${chosen}`;
  const pages = useMemoryPages(view === "mem" ? placeOf(memoryScreen) : view);
  const ranker = useMemo(() => rankerOf(source), [source]);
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
    remote: openRemote,
    register: () => {
      setView("conn");
      setConnection("add");
    },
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
            unread={unreadOf(servers)}
            onServer={(id) => setConnection(serverPlace(id))}
          />
        ) : (
          <Remotes
            place={place}
            list={servers}
            onPlace={setConnection}
            onMemory={() => showMemory("overview")}
          />
        );
      case "mem":
        return <Fragment key={whose}>{memory()}</Fragment>;
      default:
        return never(view);
    }
  };
  const memory = () => {
    if (loaded.state === "loading")
      return (
        <Loading
          title={labelOf(MEMORY_SCREENS, memoryScreen)}
          what={W.memory.overview.loading}
        />
      );
    const state = (
      <Health
        known={health}
        board={healthBoard}
        remote={remote}
        onProcess={() => setView("proc")}
      />
    );
    // A service that answers and cannot read the store's memories is what the store's state
    // is to be looked at for, so that screen goes without them.
    if (loaded.state === "failed")
      return memoryScreen === "health" && loaded.error.kind === "http" ? (
        state
      ) : (
        <Unavailable error={loaded.error} onRetry={overview.load} />
      );
    const { data } = loaded;
    const empty = (
      <Empty
        text={remote ? VIEWING.empty : undefined}
        onConnect={() => setView("conn")}
      />
    );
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
            // Two computers can have their stores at the same path.
            store={remote ? `${source.id}:${data.db}` : data.db}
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
            // A browser's settings have nothing to change there, and the app's are of
            // this computer's store.
            onRecording={
              inApp && !remote ? () => showSettings("cpersona") : undefined
            }
          />
        );
      default:
        return never(memoryScreen);
    }
  };

  // A store without a memory has no agent to write one for; what is on a server is only read.
  const mine =
    inApp && !remote && loaded.state === "ready" && loaded.data.agents.length
      ? loaded.data
      : null;
  /** The main pane, with the pages opened from it. */
  const pane = () => (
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
  );

  /** The same, under what holds for all the memory screens. */
  const shownPane = () => {
    const ofMemory = view === "mem";
    return (
      <NotDone
        version={ofMemory && notDone && !told ? notDone : null}
        onOpen={() => showSettings("update")}
      >
        {ofMemory && remote ? <FromServer>{pane()}</FromServer> : pane()}
      </NotDone>
    );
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
        {opened && setup.state.open && (
          <Setup {...setup} onRemote={ways.register} />
        )}
        <div className="ap" hidden={setup.state.open}>
          <nav className="nv" aria-label={W.shell.rail}>
            <button
              type="button"
              id="nv-search"
              className="srch"
              title={
                search.refused
                  ? W.shell.searchRefused
                  : W.shell.searchWith(onMac ? "⌘K" : "Ctrl+K")
              }
              aria-keyshortcuts="Meta+K Control+K"
              disabled={!search.open}
              onClick={search.open}
            >
              <SearchIcon />
              <span>{W.shell.search}</span>
            </button>
            <span className="srch-sep" aria-hidden="true" />
            <RailButton
              id="mem"
              current={view}
              onSelect={setView}
              icon={<MemoryIcon />}
            />
            <RailButton
              id="conn"
              title={W.shell.connectionsMeans}
              current={view}
              onSelect={setView}
              icon={<ConnectionIcon />}
            />
            <RailButton
              id="proc"
              current={view}
              onSelect={setView}
              icon={<ProcessIcon />}
            />
            <div className="sp" />
            {showsNewer ? (
              <button
                type="button"
                id="nv-update"
                title={W.update.to(newer)}
                onClick={toUpdate}
              >
                <SetupIcon />
                <span>{W.update.name}</span>
              </button>
            ) : (
              offered(setup.state) && (
                <button
                  type="button"
                  id="nv-setup"
                  title={setupName(setup.state)}
                  onClick={() => setup.send({ type: "enter" })}
                >
                  <SetupIcon />
                  <span>{setupName(setup.state)}</span>
                </button>
              )
            )}
            <RailButton
              id="set"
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
              top={
                <SourceFrame
                  source={source}
                  servers={servers}
                  store={loaded.state === "ready" ? loaded.data.db : null}
                  read={loaded.state === "ready"}
                  onManage={openRemote}
                />
              }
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
              onRemote={openRemote}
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
              <UpdateOf value={update}>
                <WriterProvider
                  store={mine?.db ?? null}
                  agents={agentsOf(mine)}
                  onWritten={overview.changed}
                >
                  {/* The process screen is the one that brings its own main pane. */}
                  {view !== "proc" && shownPane()}
                </WriterProvider>
              </UpdateOf>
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
  title?: string;
  current: View;
  onSelect: (v: View) => void;
  icon: React.ReactNode;
}) {
  const isCurrent = props.current === props.id;
  const label = W.shell.views[props.id];
  return (
    <button
      type="button"
      id={`nv-${props.id}`}
      title={props.title ?? label}
      aria-current={isCurrent ? "page" : undefined}
      onClick={() => props.onSelect(props.id)}
    >
      {isCurrent && <span className="pill" />}
      {props.icon}
      <span>{label}</span>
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
