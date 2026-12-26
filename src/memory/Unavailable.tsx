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
import { WORDS } from "../remotes/words";
import { useSource } from "../source";
import { type Facts, followReach, type Why, whyOf } from "./reach";
import { backHere } from "./Source";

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
        <h1>{onClear ? SEARCH_FAILED : "データの読み込みに失敗しました"}</h1>
        <p className="sub">CPersonaサービスでエラーが発生しました。</p>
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
export function reachText(why: Why, needed: boolean): string {
  switch (why.is) {
    case "stopped":
      switch (serviceState(why.store)) {
        case "starting":
          return " のサービスは起動処理中です。起動後も表示されない場合は、再読み込みしてください。";
        case "paused":
          return ` のサービスは停止中です。AIアプリでも記憶を使用できません。${
            why.can
              ? "起動すると記憶が表示されます。"
              : needed
                ? "CPersona+から起動するには、セットアップまたは修復が必要です。"
                : ""
          }`;
        default:
          if (why.store.old)
            return " のサービスは未起動です。AIアプリのCPersonaが2.7未満のため、自動起動には対応していません。起動すると記憶が表示されます。";
          return " のサービスは待機中です。AIアプリが次に記憶を使用するときに自動で起動するほか、「起動」で起動できます。";
      }
    case "no-service":
      return `AIアプリのCPersonaが2.7未満のため、接続できるサービスがありません。${
        needed ? "CPersona+のセットアップ後、" : ""
      }「接続」画面でCPersona+に付属するCPersonaに切り替えると、次の記憶の使用後に表示されます。`;
    case "remote":
      return "AIアプリはネットワーク上のCPersonaに接続しています。CPersona+で記憶を表示するには、サーバーを追加してください。";
    case "unset":
      return `CPersona+のセットアップが完了していないため、記憶を表示できません。セットアップ後、AIアプリで記憶を使用してください。${
        why.connector
          ? "claude.aiのコネクターで使用中のCPersonaの記憶は対象外です。"
          : ""
      }`;
    case "damaged":
      return "インストールしたCPersonaが正常に起動しません。セットアップで修復してください。";
    case "unknown":
      return "CPersonaサービスが未起動、または応答がありません。AIアプリで記憶を使用すると自動で起動するため、起動後に再読み込みしてください。";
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
        <h1>CPersonaサービスに接続できません</h1>
        <p className="sub">
          {off && "記録先 "}
          {off && (
            <span className="mono2" style={{ fontSize: 13 }}>
              {shortPath(off.store.path, home)}
            </span>
          )}
          {why ? reachText(why, needed) : "確認中…"}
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
            起動
          </button>
        )}
        {setup && (
          <button
            type="button"
            className="btn p"
            id="b-na-setup"
            onClick={props.onSetup}
          >
            セットアップを開く
          </button>
        )}
        {connections && (
          <button
            type="button"
            className={setup ? "btn" : "btn p"}
            id="b-na-conn"
            onClick={props.onConnections}
          >
            AIアプリとの接続を開く
          </button>
        )}
        {elsewhere && (
          <Go id="b-na-register" main onPress={props.onRegister}>
            {WORDS.side.add}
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
  const gone = kind === "unknown_remote";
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
        <h1>{failed ? SEARCH_FAILED : title}</h1>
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

const SEARCH_FAILED = "検索に失敗しました";

/** What went wrong, as the service says it. */
const Told = ({ message }: { message: string }) => (
  <div className="box">
    <div className="row">
      <span className="s">エラー内容</span>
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
    再読み込み
  </button>
);

const Clear = ({ onClear }: { onClear?: () => void }) =>
  onClear && (
    <button type="button" className="btn" id="b-sclear" onClick={onClear}>
      検索をクリア
    </button>
  );
