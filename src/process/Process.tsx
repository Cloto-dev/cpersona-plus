// The process screen: the stores whose CPersona service runs, the stores an AI app's
// MCP settings have CPersona open and the ones kept stopped, each with its service's
// state and the buttons that stop and start it, and whether its records have their
// embeddings, where its CPersona tells; and, in a box of its own, the embedding server,
// which is one for all of them. Each is a row of one line and one button, and a menu for
// what else can be done. A store that is only in CPersona's list of stores, such as a test
// store no AI app uses, is not listed. The log is not there yet, so its item, last in a
// menu that has others, cannot be pressed.

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { Actions, type Press } from "../Actions";
import { Loading } from "../Loading";
import { APP_ONLY, again, Nothing } from "../Nothing";
import { inApp } from "../platform";
import {
  chosen,
  failure,
  type Line,
  looked,
  noStore,
  type Own,
  type ProcessState,
  pressed,
  type Screen,
  type Store,
  type Stores,
  serviceControls,
  serviceLine,
  serviceRow,
  serviceState,
  serviceWord,
  shortPath,
  type Verb,
  type Way,
} from "./data";
import { looks } from "./looks";
import { type Answer, followVectors, vectorsRow } from "./vectors";
import "./process.css";

/** How often the states are looked at again while the screen is open. Asking is
 *  not use, so an open screen does not keep an idle service from stopping. */
const REFRESH_MS = 5000;

/** The buttons for what helps a service. */
const WAYS: Record<Way, string> = {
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
  onModel,
}: {
  own: Own;
  /** Opens the setup, or has the older CPersona replaced. */
  onSetup: () => void;
  onConnections: () => void;
  /** Opens the settings of the embedding model. */
  onModel: () => void;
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
  const embedding =
    data?.embedding && pressed(data.embedding, pressedFor[EMBEDDING]);
  const notPaused = embedding && failure(embedding.act);

  /** The service's row, whose button is what helps it, where something is wrong. */
  const serviceOf = (store: Store) => {
    const { way, ...line } = serviceRow(store, verbs, own);
    const helps = {
      renew: () => act(store.path, "start"),
      update: onSetup,
      setup: onSetup,
      connections: onConnections,
    };
    const presses: Press[] = serviceControls(store, verbs).map(
      ({ verb, to, ...button }) => ({
        ...button,
        id: `b-svc-${to}-${stores.indexOf(store)}`,
        onPress: () => act(store.path, verb),
      }),
    );
    if (way)
      presses.unshift({
        id: "b-svc-way",
        label: WAYS[way],
        disabled: store.act?.stage === "doing",
        onPress: helps[way],
      });
    const [main, ...more] = presses;
    return { ...line, main: main ?? null, more };
  };

  /** What stands in the place of the stores. */
  const nothing = () => {
    if (!inApp) return <Nothing line={APP_ONLY} />;
    if (!data)
      return (
        <Nothing
          line="サービスの状態の取得に失敗しました"
          failed
          help={again("b-proc-again", () => {
            setScreen((now) => ({ ...now, loading: true }));
            looking.current?.now();
          })}
        />
      );
    const { why, way } = noStore(own);
    return (
      <Nothing
        line={why}
        help={{
          id: "b-proc-way",
          label: WAYS[way],
          onPress: way === "setup" ? onSetup : onConnections,
        }}
      />
    );
  };

  return (
    <>
      <div className="sd" style={{ gap: 4 }}>
        <div className="h" style={{ padding: "0 8px 6px" }}>
          記録先
        </div>
        {data && !stores.length && <p className="nost">なし</p>}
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
      ) : (
        <main>
          <h1>プロセス</h1>
          {!current && <div className="box">{nothing()}</div>}
          {current && (
            // Made anew for each store, so none shows what was said of another.
            <div className="box" key={current.path}>
              <Row
                name="CPersonaサービス"
                mark={serviceState(current)}
                {...serviceOf(current)}
                log="b-log-svc"
              />
              <Vectors
                store={current.path}
                started={current.running ? (current.started_at ?? 0) : null}
                onModel={onModel}
              />
            </div>
          )}
          {embedding && (
            <div>
              <h2 className="shd">全記録先で共有</h2>
              <div className="box">
                <Row
                  name="CEmbedding"
                  mark={serviceState(embedding)}
                  line={notPaused ?? serviceLine(embedding)}
                  warn={!!notPaused}
                  // Not the prototype's restart: the app only stops it, and the next
                  // client that needs embeddings starts it again.
                  main={
                    embedding.running
                      ? {
                          id: "b-emb",
                          label: "一時停止",
                          disabled: embedding.act?.stage === "doing",
                          onPress: () => act(EMBEDDING, "pause"),
                        }
                      : null
                  }
                  log="b-log-emb"
                />
              </div>
            </div>
          )}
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
  onModel,
}: {
  store: string;
  started: number | null;
  onModel: () => void;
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
  const presses: Record<"add" | "model", Press> = {
    add: {
      id: "b-vec-add",
      label: "今すぐ追加",
      onPress: () => following.current?.press(),
    },
    model: {
      id: "b-vec-model",
      label: "モデルの設定を開く",
      onPress: onModel,
    },
  };
  return <Row {...row} main={row.main && presses[row.main]} />;
}

// A row of a box: its name, its one line, with the mark of its state also beside a problem,
// and its buttons. `log` is the id of the log's item in the menu.
function Row({
  name,
  mark,
  line,
  warn,
  main,
  more = [],
  log,
}: Line & {
  name: string;
  mark: ProcessState;
  main: Press | null;
  more?: Press[];
  log?: string;
}) {
  const logs =
    log && more.length
      ? [{ id: log, label: "ログを表示", disabled: true, onPress: () => {} }]
      : [];
  return (
    <div className="row">
      <div className="f1">
        <div className="t">{name}</div>
        <div className={warn ? "d w" : "d"} role={warn ? "alert" : undefined}>
          <span className={`mk ${mark} svc`} />
          {line}
        </div>
      </div>
      <Actions of={name} main={main} more={[...more, ...logs]} />
    </div>
  );
}
