// The process screen: the stores whose CPersona service runs, the stores an AI app's
// MCP settings have CPersona open and the ones kept stopped, each with its service's
// state and the buttons that stop and start it, and whether its records have their
// embeddings, where its CPersona tells; and, in a box of its own, the embedding server,
// which is one for all of them, so stopping it is asked about first. Each is a row of one line and one button, and a menu for
// what else can be done. A store that is only in CPersona's list of stores, such as a test
// store no AI app uses, is not listed. The log is not there yet, so its item, last in a
// menu that has others, cannot be pressed. While the memories of a server on another computer
// are looked at, that server has a box too, which only tells of it.

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { Press } from "../Actions";
import { Loading } from "../Loading";
import { APP_ONLY, again, Nothing } from "../Nothing";
import { inApp } from "../platform";
import { Confirm } from "../settings/Row";
import { useSource } from "../source";
import { W } from "../words";
import {
  type Act,
  chosen,
  type Embedding,
  embeddingRow,
  looked,
  noStore,
  type Own,
  pressed,
  type Screen,
  type Store,
  type Stores,
  serviceControls,
  serviceRow,
  serviceState,
  serviceWord,
  shortPath,
  type Verb,
  type Way,
} from "./data";
import { looks } from "./looks";
import { Row } from "./Row";
import { ServerBox } from "./Server";
import { type Answer, followVectors, vectorsRow } from "./vectors";
import "./process.css";

const SAYS = W.process;

/** How often the states are looked at again while the screen is open. Asking is
 *  not use, so an open screen does not keep an idle service from stopping. */
const REFRESH_MS = 5000;

/** The buttons for what helps a service. */
const WAYS: Record<Way, string> = {
  ...SAYS.ways,
  connections: W.shell.openConnections,
};

/** The embedding server among the services the app acts on; a store's is its path. */
const EMBEDDING = "";

export function Processes({
  own,
  onSetup,
  onConnections,
  onModel,
  onRemote,
}: {
  own: Own;
  /** Opens the setup, or has the older CPersona replaced. */
  onSetup: () => void;
  onConnections: () => void;
  /** Opens the settings of the embedding model. */
  onModel: () => void;
  /** Opens the connections at a registered server. */
  onRemote: (id: string) => void;
}) {
  const source = useSource();
  const [screen, setScreen] = useState<Screen>({
    loading: inApp,
    data: null,
    picked: null,
  });
  const [pressedFor, setPressedFor] = useState<Record<string, Verb>>({});
  // Whether the user is asked if the embedding server is to be stopped.
  const [asking, setAsking] = useState(false);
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
    await invoke("service_act", { verb, store: target }).catch(() => {});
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
  const embeddingControls = embedding ? serviceControls(embedding, verbs) : [];
  // What was asked about can be done by another program meanwhile, or no more.
  if (
    asking &&
    !embeddingControls.some((c) => c.verb === "hold" && !c.disabled)
  )
    setAsking(false);

  /** A row's one button and its menu: what helps, where something is wrong, before what
   *  else can be done. */
  const buttons = (
    of: { id: string; target: string; act: Act | null },
    way: Way | null,
    presses: Press[],
  ) => {
    const helps = {
      renew: () => act(of.target, "start"),
      update: onSetup,
      setup: onSetup,
      connections: onConnections,
    };
    const help: Press[] = way
      ? [
          {
            id: `${of.id}-way`,
            label: WAYS[way],
            disabled: of.act?.stage === "doing",
            onPress: helps[way],
          },
        ]
      : [];
    const [main, ...more] = [...help, ...presses];
    return { main: main ?? null, more };
  };

  const serviceOf = (store: Store) => {
    const { way, ...line } = serviceRow(store, verbs, own);
    const presses = serviceControls(store, verbs).map(
      ({ verb, to, ...button }) => ({
        ...button,
        id: `b-svc-${to}-${stores.indexOf(store)}`,
        onPress: () => act(store.path, verb),
      }),
    );
    const of = { id: "b-svc", target: store.path, act: store.act };
    return { ...line, ...buttons(of, way, presses) };
  };

  const embeddingOf = (server: Embedding) => {
    const { way, ...line } = embeddingRow(server, verbs, own);
    const presses = embeddingControls.map(({ verb, to, ...button }) => ({
      ...button,
      id: `b-emb-${to}`,
      ...(verb === "hold"
        ? { open: asking, onPress: () => setAsking(true) }
        : { onPress: () => act(EMBEDDING, verb) }),
    }));
    const of = { id: "b-emb", target: EMBEDDING, act: server.act };
    return { ...line, ...buttons(of, way, presses) };
  };
  const embeddingState = embedding && serviceState(embedding);

  /** What stands in the place of the stores. */
  const nothing = () => {
    if (!inApp) return <Nothing line={APP_ONLY} />;
    if (!data)
      return (
        <Nothing
          line={SAYS.failed}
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
          {SAYS.stores}
        </div>
        {data && !stores.length && <p className="nost">{SAYS.noStores}</p>}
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
        <Loading title={SAYS.title} what={SAYS.loading} />
      ) : (
        <main>
          <h1>{SAYS.title}</h1>
          {!current && <div className="box">{nothing()}</div>}
          {current && (
            // Made anew for each store, so none shows what was said of another.
            <div className="box" key={current.path}>
              <Row
                name={SAYS.service}
                mark={serviceState(current)}
                {...serviceOf(current)}
                log="b-log-svc"
              />
              <Vectors
                store={current.path}
                started={current.running ? (current.started_at ?? 0) : null}
                without={embedding?.held || embeddingState === "starting"}
                onModel={onModel}
                onConnections={onConnections}
              />
            </div>
          )}
          {embedding && (
            <div>
              <h2 className="shd">{SAYS.shared}</h2>
              <div className="box">
                <Row
                  name="CEmbedding"
                  mark={serviceState(embedding)}
                  {...embeddingOf(embedding)}
                  log="b-log-emb"
                />
                {asking && (
                  <Confirm
                    asks={SAYS.holdAsks}
                    means={SAYS.holdMeans}
                    agree={SAYS.verbs.hold}
                    back="b-emb-hold-back"
                    on="b-emb-hold-on"
                    onCancel={() => setAsking(false)}
                    onAgree={() => {
                      setAsking(false);
                      act(EMBEDDING, "hold");
                    }}
                  />
                )}
              </div>
            </div>
          )}
          {inApp && source.kind === "remote" && (
            <ServerBox key={source.id} id={source.id} onOpen={onRemote} />
          )}
        </main>
      )}
    </>
  );
}

// The row for the embeddings of `store`, whose service was started at `started`, null while
// none runs. The app's look at the services does not tell of them. `without`: the embedding
// server is kept stopped, or is only being started. One that runs although it is kept stopped
// counts as stopped, as CPersona does not use it.
function Vectors({
  store,
  started,
  without,
  onModel,
  onConnections,
}: {
  store: string;
  started: number | null;
  without?: boolean;
  onModel: () => void;
  onConnections: () => void;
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
  useEffect(
    () => following.current?.service(started, without),
    [started, without],
  );

  const row = vectorsRow(answer);
  if (!row) return null;
  const presses: Record<"add" | "model" | "connections", Press> = {
    add: {
      id: "b-vec-add",
      label: SAYS.vectors.add,
      onPress: () => following.current?.press(),
    },
    model: {
      id: "b-vec-model",
      label: SAYS.vectors.openModel,
      onPress: onModel,
    },
    connections: {
      id: "b-vec-conn",
      label: WAYS.connections,
      onPress: onConnections,
    },
  };
  return <Row {...row} main={row.main && presses[row.main]} />;
}
