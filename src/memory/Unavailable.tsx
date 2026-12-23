// The memory screens when the store cannot be read, or not ranked for the search
// applied, which can then be cleared. When no service answers, they say why as far as the
// app can tell, and offer what helps.
import { invoke } from "@tauri-apps/api/core";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { ApiError } from "../api";
import type { AppStatus } from "../connections/apps";
import { inApp } from "../platform";
import { failure, type Stores, serviceState, shortPath } from "../process/data";
import { type Facts, followReach, type Why, whyOf } from "./reach";

/** Where the screens can send the user. The app gives it to all of them at once. */
export const Ways = createContext({
  /** How the app's own CPersona stands (`Own`). */
  needed: false,
  damaged: false,
  setup: () => {},
  connections: () => {},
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

export function Unavailable({
  error,
  onRetry,
  onClear,
}: {
  error: ApiError;
  onRetry: () => void;
  /** Clears the search that failed. */
  onClear?: () => void;
}) {
  const unreachable = error.kind === "unreachable";
  const asks = unreachable && inApp;
  const ways = useContext(Ways);
  const [facts, setFacts] = useState<Facts | null | "asking">("asking");
  const following = useRef<ReturnType<typeof followReach> | null>(null);
  const retry = useRef(onRetry);
  retry.current = onRetry;
  const { needed } = ways;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `needed` only has it look again, as the setup changes what there is
  useEffect(() => {
    if (!asks) return;
    const followed = followReach(look, start, setFacts, () => retry.current());
    following.current = followed;
    return () => followed.end();
  }, [asks, needed]);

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
        onStart={(store) => following.current?.start(store)}
      />
    );
  }
  return (
    <main>
      <div>
        <h1>{onClear ? "検索に失敗しました" : "記憶を読み込めませんでした"}</h1>
        <p className="sub">
          {onClear
            ? "CPersonaサービスは応答しましたが、エラーを返しました。下の「エラー内容」を確認してください。"
            : "CPersonaサービスは応答しましたが、エラーが返されたため記憶を読み込めませんでした。"}
        </p>
      </div>
      <div className="box">
        <div className="row">
          <span className="s">エラー内容</span>
          <span className="f1">{error.message}</span>
        </div>
      </div>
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
          return " のCPersonaサービスを起動中です。起動後も記憶が表示されない場合は、「もう一度読み込む」を押してください。";
        case "paused":
          return ` のCPersonaサービスは停止中です。起動するまで、AIアプリからも記憶を使用できません。${
            why.can
              ? "「起動」を押すと、起動後に記憶が表示されます。"
              : needed
                ? "起動するには、CPersona+のセットアップが必要です。"
                : ""
          }`;
        default:
          return " のCPersonaサービスは一時停止中です。AIアプリが次に記憶を使用するときに自動で起動します。「起動」を押すと、すぐに起動して記憶が表示されます。";
      }
    case "no-service":
      return `AIアプリに設定されているCPersonaには、CPersona+が接続できるサービスが確認できません。サービスはバージョン2.7以降のCPersonaで利用できます。${
        needed ? "CPersona+をセットアップしてから、" : ""
      }「接続」画面でCPersona+に付属するCPersonaに切り替えると、AIアプリが次に記憶を使用したあとに記憶を表示できます。`;
    case "remote":
      return "AIアプリに設定されているのは、ネットワーク上のCPersonaのみです。このバージョンのCPersona+では、ネットワーク上のCPersonaの記憶は表示できません。AIアプリからは引き続き使用できます。";
    case "unset":
      return `CPersona+のセットアップが完了していないため、CPersonaサービスを起動できません。セットアップ後、接続したAIアプリが記憶を使用すると、記憶が表示されます。${
        why.connector
          ? "claude.aiのコネクターでCPersonaを使用している場合、その記憶はこのバージョンのCPersona+では表示できません。"
          : ""
      }`;
    case "damaged":
      return "CPersona+で導入したCPersonaが正常に起動しないため、CPersonaサービスを起動できません。セットアップで修復できます。修復後、接続したAIアプリが記憶を使用すると、記憶が表示されます。";
    case "unknown":
      return "このPCでCPersonaサービスが起動していないか、応答していません。CPersonaを接続したAIアプリが記憶を使用すると自動で起動し、起動後に「もう一度読み込む」を押すと再接続され、記憶が表示されます。";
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
  const helps = off?.can || setup || connections;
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
          {why ? reachText(why, needed) : "確認しています…"}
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
        <Retry onRetry={onRetry} main={!helps} />
        <Clear onClear={onClear} />
      </div>
    </main>
  );
}

/** `main`: nothing else on the screen helps more. */
const Retry = (props: { onRetry: () => void; main: boolean }) => (
  <button
    type="button"
    className={props.main ? "btn p" : "btn"}
    id="b-retry"
    onClick={props.onRetry}
  >
    もう一度読み込む
  </button>
);

const Clear = ({ onClear }: { onClear?: () => void }) =>
  onClear && (
    <button type="button" className="btn" id="b-sclear" onClick={onClear}>
      検索を解除
    </button>
  );
