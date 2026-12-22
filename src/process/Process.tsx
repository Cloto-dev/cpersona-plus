// The process screen: the stores whose CPersona service runs, the stores an AI app's
// MCP settings have CPersona open and the ones kept stopped, each with its service's
// state and the buttons that stop and start it, as the design prototype lays them out;
// and, in a box of its own, the embedding server, which is one for all of them. A store
// that is only in CPersona's list of stores, such as a test store no AI app uses, is not
// listed. The log is not there yet, so its buttons show and do nothing.
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { inApp } from "../platform";
import {
  type Control,
  chosen,
  failure,
  leftHeld,
  ordered,
  type ProcessState,
  pressed,
  type Stores,
  SWORD,
  serviceControls,
  serviceDescription,
  serviceState,
  shortPath,
  type Verb,
} from "./data";
import { looks } from "./looks";
import "./process.css";

/** How often the states are looked at again while the screen is open. Asking is
 *  not use, so an open screen does not keep an idle service from stopping. */
const REFRESH_MS = 5000;

type Shown =
  | { state: "loading" }
  | { state: "ready"; data: Stores }
  // Outside the desktop app there is no list of services to read.
  | { state: "none" };

/** The embedding server among the services whose buttons were pressed; a store's is its
 *  path. */
const EMBEDDING = "";

export function Processes() {
  const [shown, setShown] = useState<Shown>(
    inApp ? { state: "loading" } : { state: "none" },
  );
  // The store on screen, picked in the list or shown there first.
  const [picked, setPicked] = useState<string | null>(null);
  const [pressedFor, setPressedFor] = useState<Record<string, Verb>>({});
  const looking = useRef<ReturnType<typeof looks> | null>(null);

  useEffect(() => {
    if (!inApp) return;
    let live = true;
    const look = () =>
      invoke<Stores>("services")
        .then(
          (data): Shown => ({
            state: "ready",
            data: { ...data, stores: ordered(data.stores) },
          }),
          (): Shown => ({ state: "none" }),
        )
        .then((next) => {
          if (!live) return;
          setShown(next);
          if (next.state === "ready")
            setPicked((path) => chosen(next.data.stores, path)?.path ?? path);
        });
    looking.current = looks(look, REFRESH_MS);
    return () => {
      live = false;
      looking.current?.stop();
    };
  }, []);

  // The command ends when the service is in the state asked for or could not be brought
  // there. Which of the two is in the next look, and until then the button stays pressed.
  const act = async (target: string, verb: Verb) => {
    setPressedFor((before) => ({ ...before, [target]: verb }));
    await (target === EMBEDDING
      ? invoke("embedding_pause")
      : invoke("service_act", { verb, store: target })
    ).catch(() => {});
    await looking.current?.now();
    setPressedFor(({ [target]: _, ...others }) => others);
  };

  const data = shown.state === "ready" ? shown.data : null;
  const stores = (data?.stores ?? []).map((s) =>
    pressed(s, pressedFor[s.path]),
  );
  const home = data?.home ?? "";
  const verbs = data?.verbs ?? { hold: false, start: false };
  const current = chosen(stores, picked);
  const embedding =
    data?.embedding && pressed(data.embedding, pressedFor[EMBEDDING]);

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
              {embedding
                ? " のCPersonaサービスと埋め込みサーバーを管理します。"
                : " のCPersonaサービスを管理します。"}
            </p>
          </div>
          <div className="box">
            <Row
              name="CPersonaサービス"
              description={serviceDescription(current)}
              problems={[failure(current.act), leftHeld(current, verbs)]}
              state={serviceState(current)}
              actions={[
                ...serviceControls(current, verbs).map((c) =>
                  controlButton(
                    c,
                    `b-svc-${c.to}-${stores.indexOf(current)}`,
                    () => act(current.path, c.verb),
                  ),
                ),
                logButton("svc"),
              ]}
            />
          </div>
          {embedding && (
            <div>
              <h2 className="shd">共有</h2>
              <div className="box">
                <Row
                  name="埋め込みサーバー"
                  description={serviceDescription(embedding)}
                  problems={[failure(embedding.act)]}
                  state={serviceState(embedding)}
                  actions={[
                    // Not the prototype's restart: the app only stops it, and the
                    // next client that needs embeddings starts it again.
                    embedding.running &&
                      controlButton(
                        {
                          verb: "pause",
                          label: "一時停止",
                          to: "stopped",
                          disabled: embedding.act?.stage === "doing",
                        },
                        "b-emb",
                        () => act(EMBEDDING, "pause"),
                      ),
                    logButton("emb"),
                  ]}
                />
              </div>
            </div>
          )}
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

// A row of a box. Each problem, where there is one, is said in a line of its own.
function Row(props: {
  name: string;
  description: string | null;
  problems: (string | null)[];
  state: ProcessState;
  actions: React.ReactNode[];
}) {
  return (
    <div className="row pr">
      <div className="f1">
        <div className="t">{props.name}</div>
        {props.description && <div className="d">{props.description}</div>}
        {props.problems.map(
          (problem) =>
            problem && (
              <div className="d w" role="alert" key={problem}>
                {problem}
              </div>
            ),
        )}
      </div>
      <div className="ps">
        <span className={`mk ${props.state} svc`} />
        <span>{SWORD[props.state]}</span>
      </div>
      <div className="acts w236">{props.actions}</div>
    </div>
  );
}

function controlButton(control: Control, id: string, onClick: () => void) {
  return (
    <button
      type="button"
      className={control.primary ? "btn p" : "btn"}
      id={id}
      key={control.to}
      disabled={control.disabled}
      onClick={onClick}
    >
      {control.label}
    </button>
  );
}

function logButton(of: "svc" | "emb") {
  return (
    <button type="button" className="btn" id={`b-log-${of}`} key="log" disabled>
      ログを表示
    </button>
  );
}
