import { useEffect, useRef, useState } from "react";
import { mountFlutedGallery } from "./background/flutedGallery";
import {
  ConnectionIcon,
  ListIcon,
  MemoryIcon,
  ProcessIcon,
  SearchIcon,
  SettingsIcon,
} from "./icons";
import {
  CONNECTION_FILTERS,
  MEMORY_SCREENS,
  type MemoryScreen,
  SETTINGS_SECTIONS,
  type SettingsSection,
  type View,
} from "./screens";

// macOS draws its window buttons over the app's own title bar; elsewhere the
// system title bar stays and the app does not draw a second one.
const overlaidTitleBar = navigator.userAgent.includes("Mac");

export default function App() {
  const [view, setView] = useState<View>("mem");
  const [memoryScreen, setMemoryScreen] = useState<MemoryScreen>("overview");
  const [section, setSection] = useState<SettingsSection>("general");
  const [connectionFilter, setConnectionFilter] = useState("all");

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
      <WindowBackground />
      <div id="wb">
        <div className="ap">
          <nav className="nv" aria-label="表示">
            <button
              type="button"
              id="nv-search"
              className="srch"
              title="検索 (⌘K)"
              aria-keyshortcuts="Meta+K Control+K"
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
                </SideItem>
              ))}
            </div>
          )}
          {view === "proc" && (
            <div className="sd" style={{ gap: 4 }}>
              <div className="h" style={{ padding: "0 8px 6px" }}>
                記録先
              </div>
            </div>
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
          <main>
            <h1>{screenTitle(view, memoryScreen, section)}</h1>
          </main>
        </div>
      </div>
    </section>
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
