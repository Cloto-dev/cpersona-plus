// The process screen: the stores whose CPersona service runs and the stores an AI
// app's MCP settings have CPersona open, each with its service's state, as the
// design prototype lays them out. A store that is only in CPersona's list of stores,
// such as a test store no AI app uses, is not listed. It reads; starting, stopping
// and pausing a service, the embedding server's state and the log are not there
// yet, so their buttons show and do nothing.
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { inApp } from "../platform";
import {
  chosen,
  ordered,
  type ProcessState,
  type Stores,
  SWORD,
  serviceDescription,
  serviceState,
  shortPath,
} from "./data";
import "./process.css";

/** How often the states are looked at again while the screen is open. Asking is
 *  not use, so an open screen does not keep an idle service from stopping. */
const REFRESH_MS = 5000;

type Shown =
  | { state: "loading" }
  | { state: "ready"; data: Stores }
  // Outside the desktop app there is no list of services to read.
  | { state: "none" };

export function Processes() {
  const [shown, setShown] = useState<Shown>(
    inApp ? { state: "loading" } : { state: "none" },
  );
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    if (!inApp) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let live = true;
    const look = () => {
      invoke<Stores>("services")
        .then(
          (data): Shown => ({ state: "ready", data }),
          (): Shown => ({ state: "none" }),
        )
        .then((next) => {
          if (!live) return;
          setShown(next);
          // The next look waits for this one, so two never overlap.
          timer = setTimeout(look, REFRESH_MS);
        });
    };
    look();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, []);

  const stores = shown.state === "ready" ? ordered(shown.data.stores) : [];
  const home = shown.state === "ready" ? shown.data.home : "";
  const current = chosen(stores, picked);

  return (
    <>
      <div className="sd" style={{ gap: 4 }}>
        <div className="h" style={{ padding: "0 8px 6px" }}>
          記録先
        </div>
        {stores.map((s, i) => (
          <button
            type="button"
            className="it st2"
            id={`ps-${i}`}
            key={s.path}
            aria-current={s === current ? "true" : undefined}
            onClick={() => setPicked(s.path)}
          >
            {s === current && <span className="pill" />}
            <span className="mono2 ell" style={{ maxWidth: "100%" }}>
              {shortPath(s.path, home)}
            </span>
            <span className="c">{SWORD[serviceState(s)]}</span>
          </button>
        ))}
      </div>
      {shown.state === "loading" ? (
        <main />
      ) : current ? (
        <main>
          <div>
            <h1>プロセス</h1>
            {/* One text node on each side of the path, as the prototype has it: a
                space split off into its own node shifts the text by a pixel. */}
            <p className="sub">
              {"記録先 "}
              <span className="mono2" style={{ fontSize: 13 }}>
                {shortPath(current.path, home)}
              </span>
              {" のCPersonaサービスと埋め込みサーバーを管理します。"}
            </p>
          </div>
          <div className="box">
            <Row
              name="CPersonaサービス"
              description={serviceDescription(current)}
              state={serviceState(current)}
              actions={serviceActions(
                serviceState(current),
                stores.indexOf(current),
              )}
            />
            {/* The embedding server's state is not known to the app yet. */}
            <Row
              name="埋め込みサーバー"
              description={null}
              state={null}
              actions={[logButton("emb")]}
            />
          </div>
          <div className="ex">
            <b>一時停止</b>
            <span>
              サービスを一時的に停止します。AIアプリが次に記憶を使用するときに自動で起動します。
            </span>
            <b>停止</b>
            <span>
              起動するまでサービスを停止します。停止中はAIアプリから記憶を使用できず、AIアプリには停止中であることが通知されます。
            </span>
          </div>
        </main>
      ) : (
        <main>
          <div>
            <h1>プロセス</h1>
          </div>
        </main>
      )}
    </>
  );
}

// A row of the box. The mark and the word are the service's (SWORD); a row whose
// state is not known shows neither.
function Row(props: {
  name: string;
  description: string | null;
  state: ProcessState | null;
  actions: React.ReactNode[];
}) {
  return (
    <div className="row pr">
      <div className="f1">
        <div className="t">{props.name}</div>
        {props.description && <div className="d">{props.description}</div>}
      </div>
      <div className="ps">
        {props.state && (
          <>
            <span className={`mk ${props.state} svc`} />
            <span>{SWORD[props.state]}</span>
          </>
        )}
      </div>
      <div className="acts w236">{props.actions}</div>
    </div>
  );
}

// The prototype's buttons for a service that runs and for one that starts again
// when an AI app uses memory: every listed store whose service does not run is one
// an AI app's settings name (the app tells no other state yet). They do nothing
// yet.
function serviceActions(state: ProcessState, index: number): React.ReactNode[] {
  const button = (label: string, to: ProcessState, primary = false) => (
    <button
      type="button"
      className={primary ? "btn p" : "btn"}
      id={`b-svc-${to}-${index}`}
      key={to}
      disabled
    >
      {label}
    </button>
  );
  if (state === "running")
    return [
      button("一時停止", "stopped"),
      button("停止", "paused"),
      logButton("svc"),
    ];
  return [
    button("起動", "running", true),
    button("停止", "paused"),
    logButton("svc"),
  ];
}

function logButton(of: "svc" | "emb") {
  return (
    <button type="button" className="btn" id={`b-log-${of}`} key="log" disabled>
      ログを表示
    </button>
  );
}
