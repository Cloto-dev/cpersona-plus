import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiGet, asApiError, type Overview as OverviewData } from "./api";
import { mountFlutedGallery } from "./background/flutedGallery";
import { Connections, filterCounts } from "./connections/Connections";
import { useConnections } from "./connections/status";
import { Entities } from "./entities/Entities";
import { fmt } from "./format";
import { Graph } from "./graph/Graph";
import { History } from "./history/History";
import {
  ConnectionIcon,
  ListIcon,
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
import { inApp, onMac, overlaidTitleBar } from "./platform";
import { Processes } from "./process/Process";
import { Profiles } from "./profiles/Profiles";
import {
  CONNECTION_FILTERS,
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
  const [section, setSection] = useState<SettingsSection>("general");
  const [connectionFilter, setConnectionFilter] = useState("all");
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
  // biome-ignore lint/correctness/useExhaustiveDependencies: `setupStage` only has it read again, as the setup starts the service
  useEffect(() => {
    if (!shown) return;
    overview.load();
    return overview.drop;
  }, [shown, setupStage, overview]);

  const showMemory = useCallback((screen: MemoryScreen) => {
    setView("mem");
    setMemoryScreen(screen);
  }, []);
  const search = useSearch(
    shown ? ranker : null,
    loaded.state === "ready" ? loaded.data : null,
    view,
    memoryScreen,
    showMemory,
  );

  const needed = unfinished(setup.state);
  const ways = {
    needed,
    damaged: damaged(setup.state),
    stage: setupStage,
    setup: () => setup.send({ type: "enter" }),
    connections: () => setView("conn"),
  };
  const main = () => {
    if (view === "set")
      return (
        <Settings
          section={section}
          shown={shown}
          unset={needed}
          onStore={() => setup.send({ type: "again" })}
        />
      );
    // The process screen draws its own side list and main pane.
    if (view === "proc") return null;
    if (view === "conn")
      return (
        <Connections
          found={found}
          filter={connectionFilter}
          damaged={damaged(setup.state)}
          onStore={() => setup.send({ type: "again" })}
          onSetup={ways.setup}
        />
      );
    if (view !== "mem")
      return <Placeholder title={screenTitle(view, memoryScreen, section)} />;
    if (loaded.state === "loading")
      return (
        <Loading
          title={screenTitle(view, memoryScreen, section)}
          what="記憶の概要を読み込み中…"
        />
      );
    if (loaded.state === "failed")
      return <Unavailable error={loaded.error} onRetry={overview.load} />;
    if (memoryScreen === "overview")
      return loaded.data.counts.memories ? (
        <Overview data={loaded.data} />
      ) : (
        <Empty onConnect={() => setView("conn")} />
      );
    if (memoryScreen === "list") return <List search={search.list} />;
    // As in the prototype, with no memory the episodes screen is the empty screen.
    if (memoryScreen === "episodes")
      return loaded.data.counts.memories ? (
        <Episodes search={search.episodes} />
      ) : (
        <Empty onConnect={() => setView("conn")} />
      );
    if (memoryScreen === "entities")
      return <Entities onConnect={() => setView("conn")} />;
    if (memoryScreen === "network")
      return loaded.data.counts.memories ? (
        <Graph
          store={loaded.data.db}
          onProfile={(agent) => {
            setProfileFocus(agent);
            setMemoryScreen("profiles");
          }}
          search={search.graph}
        />
      ) : (
        <Empty onConnect={() => setView("conn")} />
      );
    if (memoryScreen === "profiles")
      return loaded.data.counts.memories ? (
        <Profiles
          agents={loaded.data.agents}
          focus={profileFocus}
          onFocusTaken={takeProfileFocus}
        />
      ) : (
        <Empty onConnect={() => setView("conn")} />
      );
    if (memoryScreen === "history")
      return <History agents={loaded.data.agents.map((a) => a.id)} />;
    return <Placeholder title={screenTitle(view, memoryScreen, section)} />;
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
            <div className="sd">
              {MEMORY_SCREENS.map((entry) =>
                "heading" in entry ? (
                  <div className="gh" key={entry.heading}>
                    {entry.heading}
                  </div>
                ) : (
                  <SideItem
                    key={entry.id}
                    id={`msub-${entry.id}`}
                    marked
                    current={memoryScreen === entry.id}
                    onSelect={() => setMemoryScreen(entry.id)}
                  >
                    <span className="nl">
                      <ListIcon>{entry.icon}</ListIcon>
                      <span>{entry.label}</span>
                    </span>
                    {sideCount(entry.id, loaded)}
                  </SideItem>
                ),
              )}
            </div>
          )}
          {view === "conn" && (
            <div className="sd">
              <div className="h">表示</div>
              {CONNECTION_FILTERS.map(([id, label]) => (
                <SideItem
                  key={id}
                  id={`cf-${id}`}
                  current={connectionFilter === id}
                  onSelect={() => setConnectionFilter(id)}
                >
                  <span>{label}</span>
                  {connectionCounts && (
                    <span className="c">{connectionCounts[id]}</span>
                  )}
                </SideItem>
              ))}
            </div>
          )}
          {shown && view === "proc" && (
            <Processes
              own={{ ...ways, outdated: setup.state.outdated }}
              onSetup={ways.setup}
              onConnections={ways.connections}
              onModel={() => {
                setView("set");
                setSection("model");
              }}
            />
          )}
          {view === "set" && (
            <div className="sd">
              <div className="h">設定</div>
              {SETTINGS_SECTIONS.map(([id, label]) => (
                <SideItem
                  key={id}
                  id={`sec-${id}`}
                  current={section === id}
                  onSelect={() => setSection(id)}
                >
                  <span>{label}</span>
                </SideItem>
              ))}
            </div>
          )}
          <Seen value={shown}>
            <Ways value={ways}>{main()}</Ways>
          </Seen>
        </div>
      </div>
      {search.bar}
    </section>
  );
}

// A screen not brought over yet: its title only.
function Placeholder({ title }: { title: string }) {
  return (
    <main>
      <h1>{title}</h1>
    </main>
  );
}

function screenTitle(
  view: View,
  memoryScreen: MemoryScreen,
  section: SettingsSection,
): string {
  if (view === "mem") {
    const entry = MEMORY_SCREENS.find(
      (e) => "id" in e && e.id === memoryScreen,
    );
    return entry && "label" in entry ? entry.label : "";
  }
  if (view === "conn") return "AIアプリとの接続";
  if (view === "proc") return "プロセス";
  return SETTINGS_SECTIONS.find(([id]) => id === section)?.[1] ?? "";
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

function SideItem(props: {
  id: string;
  marked?: boolean;
  current: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className={props.marked ? "it m" : "it"}
      id={props.id}
      aria-current={props.current ? "true" : undefined}
      onClick={props.onSelect}
    >
      {props.current && <span className="pill" />}
      {props.children}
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
