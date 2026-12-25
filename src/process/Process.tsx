// The process screen: the stores whose CPersona service runs, the stores an AI app's
// MCP settings have CPersona open and the ones kept stopped, each with its service's
// state and the buttons that stop and start it, as the design prototype lays them out,
// and whether its records have their embeddings, where its CPersona tells;
// and, in a box of its own, the embedding server, which is one for all of them. A store
// that is only in CPersona's list of stores, such as a test store no AI app uses, is not
// listed. The log is not there yet, so its buttons show and do nothing.

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { Loading } from "../Loading";
import { inApp } from "../platform";
import {
  behind,
  type Control,
  chosen,
  failure,
  leftHeld,
  looked,
  notStarted,
  type Own,
  type ProcessState,
  pressed,
  type Screen,
  type Stores,
  SWORD,
  serviceControls,
  serviceDescription,
  serviceState,
  serviceWord,
  shortPath,
  type Verb,
} from "./data";
import { looks } from "./looks";
import { type Answer, followVectors, vectorsRow } from "./vectors";
import "./process.css";

/** How often the states are looked at again while the screen is open. Asking is
 *  not use, so an open screen does not keep an idle service from stopping. */
const REFRESH_MS = 5000;

/** The buttons that lead on from a service that cannot be started. */
const WAYS = {
  setup: "セットアップを開く",
  renew: "アップデート",
  update: "アップデート",
  connections: "AIアプリとの接続を開く",
};

/** The embedding server among the services whose buttons were pressed; a store's is its
 *  path. */
const EMBEDDING = "";

export function Processes({
  own,
  onSetup,
  onConnections,
}: {
  own: Own;
  /** Opens the setup, or has the older CPersona replaced. */
  onSetup: () => void;
  onConnections: () => void;
}) {
  const [screen, setScreen] = useState<Screen>({
    loading: inApp,
    data: null,
    picked: null,
  });
  const [pressedFor, setPressedFor] = useState<Record<string, Verb>>({});
  const looking = useRef<ReturnType<typeof looks> | null>(null);

  useEffect(() => {
    if (!inApp) return;
    let live = true;
    const look = () =>
      invoke<Stores>("services")
        .catch(() => null)
        .then((found) => {
          if (live) setScreen((before) => looked(before, found));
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

  const { data, picked } = screen;
  const stores = (data?.stores ?? []).map((s) =>
    pressed(s, pressedFor[s.path]),
  );
  const home = data?.home ?? "";
  const verbs = data?.verbs ?? { hold: false, start: false };
  const current = chosen(stores, picked);
  const stuck =
    current && (behind(current, verbs, own) ?? notStarted(current, verbs, own));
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
            onClick={() => setScreen((now) => ({ ...now, picked: s.path }))}
          >
            {s === current && <span className="pill" />}
            <span className="mono2 ell" style={{ maxWidth: "100%" }}>
              {shortPath(s.path, home)}
            </span>
            <span className="c">{serviceWord(s)}</span>
          </button>
        ))}
      </div>
      {screen.loading ? (
        <Loading title="プロセス" what="サービスの状態を確認中…" />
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
                ? " のCPersonaサービスとCEmbeddingを管理します。"
                : " のCPersonaサービスを管理します。"}
            </p>
          </div>
          <div className="box">
            <Row
              name="CPersonaサービス"
              description={serviceDescription(current)}
              problems={[
                failure(current.act),
                leftHeld(current, verbs),
                stuck?.why ?? null,
              ]}
              way={
                stuck?.way && (
                  <button
                    type="button"
                    className="btn"
                    id="b-svc-way"
                    onClick={() => {
                      if (stuck.way === "connections") onConnections();
                      else if (stuck.way === "renew")
                        act(current.path, "start");
                      else onSetup();
                    }}
                  >
                    {WAYS[stuck.way]}
                  </button>
                )
              }
              state={serviceState(current)}
              word={serviceWord(current)}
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
            {/* Made anew for each store, so none shows what was said of another. */}
            <Vectors
              key={current.path}
              store={current.path}
              started={current.running ? (current.started_at ?? 0) : null}
            />
          </div>
          {embedding && (
            <div>
              <h2 className="shd">全記録先で共有</h2>
              <div className="box">
                <Row
                  name="CEmbedding"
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
            <b>待機中</b>
            <span>
              一定時間使用されないとサービスが自動で停止し、次に記憶を使用するときに自動で起動します。
            </span>
            <b>一時停止</b>
            <span>
              サービスを待機中にします。次に記憶を使用するときに自動で起動します。
            </span>
            <b>停止</b>
            <span>
              サービスを停止します。停止中はAIアプリから記憶を使用できず、AIアプリには停止中であることが通知されます。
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

// The row for the embeddings of `store`, whose service was started at `started`, null while
// none runs. The app's look at the services does not tell of them.
function Vectors({
  store,
  started,
}: {
  store: string;
  started: number | null;
}) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const following = useRef<ReturnType<typeof followVectors> | null>(null);
  useEffect(() => {
    const followed = followVectors(
      () => invoke<Answer>("vectors", { store }),
      () => invoke("vectors_add", { store }),
      setAnswer,
      window,
    );
    following.current = followed;
    return () => followed.end();
  }, [store]);
  useEffect(() => following.current?.service(started), [started]);

  const row = vectorsRow(answer);
  if (!row) return null;
  return (
    <Row
      name={row.name}
      description={row.description}
      problems={[row.problem]}
      state={row.mark}
      word={row.word}
      actions={[
        row.canAdd && (
          <button
            type="button"
            className="btn"
            id="b-vec-add"
            key="add"
            onClick={() => following.current?.press()}
          >
            今すぐ追加
          </button>
        ),
      ]}
    />
  );
}

// A row of a box. Each problem, where there is one, is said in a line of its own.
// `word` stands beside the mark, the state's own unless the row has another, and `way` under
// the problems, which it helps with.
function Row(props: {
  name: string;
  description: string | null;
  problems: (string | null)[];
  way?: React.ReactNode;
  state: ProcessState;
  word?: string;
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
        {props.way && <div className="way">{props.way}</div>}
      </div>
      <div className="ps">
        <span className={`mk ${props.state} svc`} />
        <span>{props.word ?? SWORD[props.state]}</span>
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
