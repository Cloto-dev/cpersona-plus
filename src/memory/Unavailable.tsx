// The memory screens when the store cannot be read, or not ranked for the search
// applied, which can then be cleared. When no service answers, they say why as far as the
// app can tell, and offer what helps. Of a server on another computer they say what is to be
// done about that server, and nothing of the services here.
import { invoke } from "@tauri-apps/api/core";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { ApiError } from "../api";
import type { AppStatus } from "../connections/apps";
import { usePassedFocus } from "../passFocus";
import { inApp } from "../platform";
import { failure, type Stores, serviceState, shortPath } from "../process/data";
import { remotes } from "../remotes/api";
import { known } from "../remotes/known";
import { VIEWING, whyNot } from "../remotes/viewingWords";
import { useSource } from "../source";
import { W } from "../words";
import { type Facts, followReach, type Why, whyOf } from "./reach";
import { backHere } from "./Source";

const { unavailable: WORDS, reach: REACH } = W.memory;

/** Where the screens can send the user. The app gives it to all of them at once. */
export const Ways = createContext({
  /** How the app's own CPersona stands (`Own`). */
  needed: false,
  damaged: false,
  /** Another one when the setup, which can go on behind the screens, came further. */
  stage: "done",
  setup: () => {},
  connections: () => {},
  /** The connections screen at a registered server. */
  remote: (_id: string | null) => {},
  /** Where a CPersona on another computer is registered. */
  register: () => {},
});

const look = async (): Promise<Facts> => {
  const [stores, apps] = await Promise.all([
    invoke<Stores>("services"),
    invoke<AppStatus[]>("connections_status"),
  ]);
  return { stores, apps };
};
const start = (store: string) =>
  invoke("service_act", { verb: "start", store });

interface Lost {
  error: ApiError;
  onRetry: () => void;
  /** Clears the search that failed. */
  onClear?: () => void;
}

export function Unavailable(lost: Lost) {
  const source = useSource();
  return source.kind === "remote" ? (
    <ServerUnavailable id={source.id} {...lost} />
  ) : (
    <ServiceUnavailable {...lost} />
  );
}

function ServiceUnavailable({ error, onRetry, onClear }: Lost) {
  const unreachable = error.kind === "unreachable";
  const asks = unreachable && inApp;
  const ways = useContext(Ways);
  const [facts, setFacts] = useState<Facts | null | "asking">("asking");
  const following = useRef<ReturnType<typeof followReach> | null>(null);
  const retry = useRef(onRetry);
  retry.current = onRetry;
  const { needed, stage } = ways;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `stage` only has it look again, as the setup changes what there is
  useEffect(() => {
    if (!asks) return;
    const followed = followReach(look, start, setFacts, () => retry.current());
    following.current = followed;
    return () => followed.end();
  }, [asks, stage]);

  if (unreachable) {
    const found = asks ? facts : null;
    return (
      <Unreachable
        why={
          found === "asking"
            ? null
            : found
              ? whyOf(found, ways)
              : { is: "unknown" }
        }
        home={found && found !== "asking" ? found.stores.home : ""}
        needed={needed}
        onRetry={onRetry}
        onClear={onClear}
        onSetup={ways.setup}
        onConnections={ways.connections}
        onRegister={ways.register}
        onStart={(store) => following.current?.start(store)}
      />
    );
  }
  return (
    <main>
      <div>
        <h1>{onClear ? WORDS.searchFailed : WORDS.failed}</h1>
        <p className="sub">{WORDS.serviceError}</p>
      </div>
      <Told message={error.message} />
      <div style={{ display: "flex", gap: 8 }}>
        <Retry onRetry={onRetry} main />
        <Clear onClear={onClear} />
      </div>
    </main>
  );
}

/** What is said of each reason; of a service that is stopped, after its store's path. */
function reachText(why: Why, needed: boolean): string {
  switch (why.is) {
    case "stopped":
      switch (serviceState(why.store)) {
        case "starting":
          return REACH.starting;
        case "paused":
          return REACH.stopped(why.can ? "start" : needed ? "setup" : null);
        default:
          return why.store.old ? REACH.notStarted : REACH.idle;
      }
    case "no-service":
      return REACH.noService(needed);
    case "remote":
      return REACH.remote;
    case "unset":
      return REACH.unset(why.connector);
    case "damaged":
      return REACH.damaged;
    case "unknown":
      return REACH.unknown;
  }
}

/** No service answers. `why` is null until it is known. */
export function Unreachable(props: {
  why: Why | null;
  home: string;
  needed: boolean;
  onRetry: () => void;
  onClear?: () => void;
  onSetup: () => void;
  onConnections: () => void;
  onRegister: () => void;
  onStart: (store: string) => void;
}) {
  const { why, home, needed, onRetry, onClear } = props;
  const off = why?.is === "stopped" ? why : null;
  const failed = off && failure(off.store.act);
  // Only the user starts it, and there is no CPersona to do it with.
  const stuck = off && !off.can && serviceState(off.store) === "paused";
  const setup =
    why?.is === "unset" ||
    why?.is === "damaged" ||
    (needed && (why?.is === "no-service" || stuck));
  const connections = why?.is === "no-service";
  const elsewhere = why?.is === "remote";
  const helps = off?.can || setup || connections || elsewhere;
  return (
    <main>
      <div>
        <h1>{W.shell.noService}</h1>
        <p className="sub">
          {off && REACH.store}
          {off && (
            <span className="mono2" style={{ fontSize: 13 }}>
              {shortPath(off.store.path, home)}
            </span>
          )}
          {why ? reachText(why, needed) : W.shell.asking}
        </p>
        {failed && (
          <p className="d w" role="alert">
            {failed}
          </p>
        )}
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        {off?.can && (
          <button
            type="button"
            className="btn p"
            id="b-na-start"
            onClick={() => props.onStart(off.store.path)}
          >
            {WORDS.start}
          </button>
        )}
        {setup && (
          <button
            type="button"
            className="btn p"
            id="b-na-setup"
            onClick={props.onSetup}
          >
            {WORDS.setup}
          </button>
        )}
        {connections && (
          <button
            type="button"
            className={setup ? "btn" : "btn p"}
            id="b-na-conn"
            onClick={props.onConnections}
          >
            {W.shell.openConnections}
          </button>
        )}
        {elsewhere && (
          <Go id="b-na-register" main onPress={props.onRegister}>
            {W.remotes.side.add}
          </Go>
        )}
        <Retry onRetry={onRetry} main={!helps} />
        <Clear onClear={onClear} />
      </div>
    </main>
  );
}

/** The same of the server `id` on another computer. */
function ServerUnavailable({
  id,
  error,
  onRetry,
  onClear,
}: Lost & { id: string }) {
  const ways = useContext(Ways);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    // The list has the server as it was before this, and then as it was meanwhile.
    known.renew();
    return () => {
      live.current = false;
      known.renew();
    };
  }, []);
  const [checking, setChecking] = useState<"asked" | "failed" | null>(null);
  // The app keeps that a server does not serve its memories, being too old or not set to, and
  // asks it for none until it has looked at it again.
  const check = () => {
    setChecking("asked");
    const over = (then: () => void) => () => {
      if (live.current) then();
    };
    remotes.check(id).then(
      over(onRetry),
      over(() => setChecking("failed")),
    );
  };
  const { kind } = error;
  const old = kind === "legacy_server" || kind === "not_open";
  // Nothing that is done here, or on its screen, brings it back.
  const gone = kind === "unknown_remote" || kind === "unread_remote";
  const signedOut = kind === "auth_expired";
  const refused = kind === "http" && error.status === 403;
  const failed = kind === "http" && onClear;
  const { title, text } = whyNot(error);
  const toServer = (
    <Go id="b-na-remote" main={signedOut} onPress={() => ways.remote(id)}>
      {VIEWING.toServer}
    </Go>
  );
  return (
    <main>
      <div>
        <h1>{failed ? WORDS.searchFailed : title}</h1>
        <p className="sub">{text}</p>
        {checking === "failed" && (
          <p className="d w" role="alert">
            {VIEWING.recheckFailed}
          </p>
        )}
        {checking === "asked" && (
          <p className="d" role="status">
            {VIEWING.rechecking}
          </p>
        )}
      </div>
      {kind === "http" && <Told message={error.message} />}
      <div style={{ display: "flex", gap: 8 }}>
        {gone && (
          <Go id="b-na-back" main onPress={backHere}>
            {VIEWING.back}
          </Go>
        )}
        {signedOut && toServer}
        {old ? (
          <Go id="b-na-check" main busy={checking === "asked"} onPress={check}>
            {VIEWING.recheck}
          </Go>
        ) : (
          <Retry onRetry={onRetry} main={!gone && !signedOut} />
        )}
        {(old || refused || kind === "per_subject") && toServer}
        <Clear onClear={onClear} />
      </div>
    </main>
  );
}

const Go = (props: {
  id: string;
  main?: boolean;
  /** What it was pressed for is on its way. */
  busy?: boolean;
  onPress: () => void;
  children: string;
}) => (
  <button
    ref={usePassedFocus<HTMLButtonElement>()}
    type="button"
    className={props.main ? "btn p" : "btn"}
    id={props.id}
    aria-disabled={props.busy || undefined}
    onClick={props.busy ? undefined : props.onPress}
  >
    {props.children}
  </button>
);

/** What went wrong, as the service says it. */
const Told = ({ message }: { message: string }) => (
  <div className="box">
    <div className="row">
      <span className="s">{WORDS.error}</span>
      <span className="f1">{message}</span>
    </div>
  </div>
);

/** `main`: nothing else on the screen helps more. */
const Retry = (props: { onRetry: () => void; main: boolean }) => (
  <button
    ref={usePassedFocus<HTMLButtonElement>()}
    type="button"
    className={props.main ? "btn p" : "btn"}
    id="b-retry"
    onClick={props.onRetry}
  >
    {W.shell.again}
  </button>
);

const Clear = ({ onClear }: { onClear?: () => void }) =>
  onClear && (
    <button type="button" className="btn" id="b-sclear" onClick={onClear}>
      {W.search.clear}
    </button>
  );
