// The first-run setup, as the design prototype draws it: the steps on the left over
// the fluted glass, and the step that shows on the right.
import { useEffect, useRef } from "react";
import { useDark } from "../agentMark";
import { mountFlutedGallery } from "../background/flutedGallery";
import { APPS, type AppId } from "../connections/apps";
import { shortPath } from "../process/data";
import { WORDS } from "../remotes/words";
import { Loader } from "./Loader";
import {
  canGoBack,
  connectable,
  finished,
  picked,
  type RowId,
  type Run,
  type SetupEvent,
  type Setup as State,
  type StoreChoice,
  storeChoice,
  updates,
} from "./machine";
import {
  appNote,
  goesOnWith,
  lastUsed,
  type ModelStep,
  modelStep,
  noModel,
  notShared,
  offerText,
  rowsOf,
  rowView,
  runHead,
  STORES,
  setupName,
  steps,
  storeTitle,
} from "./view";
import "./setup.css";

type Send = (event: SetupEvent) => void;

export function Setup({
  state,
  send,
  onRemote,
}: {
  state: State;
  send: Send;
  /** Shows where a CPersona on another computer is registered. */
  onRemote: () => void;
}) {
  const model = modelStep(state);
  return (
    <div className="su">
      <Steps state={state} />
      <div className="su-r">
        {!updates(state) && (
          <div className="k" id="sk">
            ステップ{state.step}/4
          </div>
        )}
        <div id="sc" className="in" key={state.step}>
          {state.step === 1 && (
            <>
              <StoreStep state={state} send={send} />
              <div style={{ marginTop: 14 }}>
                <button
                  type="button"
                  className="lnk"
                  id="b-setup-remote"
                  onClick={() => {
                    // The setup is there to go on with for who also wants a store here.
                    send({ type: "leave" });
                    onRemote();
                  }}
                >
                  {WORDS.setup.remote}
                </button>
              </div>
            </>
          )}
          {state.step === 2 && (
            <EmbeddingStep model={model} store={goesOnWith(state)} />
          )}
          {state.step === 3 && <AppsStep state={state} send={send} />}
          {state.step === 4 && state.run && (
            <RunStep state={state} run={state.run} send={send} />
          )}
        </div>
        <Buttons state={state} model={model} send={send} />
      </div>
    </div>
  );
}

const Check = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <path
      d="M2.5 6.2 5 8.6 9.6 3.6"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

function Steps({ state }: { state: State }) {
  const ref = useRef<HTMLDivElement>(null);
  const dark = useDark();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const background = mountFlutedGallery(el, {
      dark,
      reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
      strength: 1,
    });
    el.firstElementChild?.setAttribute("data-nbg", "1");
    return () => background.destroy();
  }, [dark]);
  return (
    <div
      className="su-l"
      ref={ref}
      style={{ "--sbgo": dark ? 0.45 : 0.85 } as React.CSSProperties}
    >
      <h1 className="vt">{setupName(state)}</h1>
      {!updates(state) && (
        <div className="rail">
          <div id="rl">
            {steps(state).map(({ label, sub }, i) => {
              const n = i + 1;
              const at =
                n < state.step ? " done" : n === state.step ? " cur" : "";
              // The step just left has its mark drawn.
              const left =
                at === " done" &&
                n === state.before &&
                state.step > state.before;
              return (
                <div className="rs" key={label}>
                  <div className="col">
                    <div className={`dot${at}${left ? " new" : ""}`}>
                      {at === " cur" && <span className="pill" />}
                      {at === " done" ? <Check /> : <b>{n}</b>}
                    </div>
                    {n < 4 && <div className="vl" />}
                  </div>
                  <div style={{ paddingTop: 1 }}>
                    <div className={`lb${at}`}>{label}</div>
                    <div className="sub">{sub}</div>
                  </div>
                </div>
              );
            })}
          </div>
          <p className="foot">AIアプリの接続はセットアップ後も変更できます。</p>
        </div>
      )}
    </div>
  );
}

const EMPTY = "空の記録先を作成します";
const MADE = "前回のセットアップで作成済みの記録先です";

// With no store there yet the step only shows the one that is made: there is nothing to
// choose.
export function StoreStep({ state, send }: { state: State; send: Send }) {
  const { store, unkept } = state;
  const choice = storeChoice(state);
  const known = typeof store === "string" ? null : store;
  return (
    <>
      <h2>{storeTitle(state)}</h2>
      <p className="lead">記憶の保存先はこのPC内のファイルです</p>
      {store === "asking" && <p className="small">確認中…</p>}
      {store === "failed" && (
        <p className="d w">記録先の情報を読み込めませんでした</p>
      )}
      {unkept && <p className="d w">記録先の選択の保存に失敗しました</p>}
      {known && (
        <div className="opts">
          {known.existing && choice ? (
            <>
              <StoreOption
                id="existing"
                chosen={choice}
                apart={known.existing.apart}
                send={send}
              >
                <StoreText
                  title={STORES.existing}
                  text={lastUsed(known.existing.last_used)}
                  path={shortPath(known.existing.path, known.home)}
                />
              </StoreOption>
              <StoreOption
                id="new"
                chosen={choice}
                apart={known.new.apart}
                send={send}
              >
                <StoreText
                  title={STORES.new}
                  text={known.new.made ? MADE : EMPTY}
                  path={shortPath(known.new.path, known.home)}
                />
              </StoreOption>
            </>
          ) : (
            <div className="opt">
              <span className="oc">
                <StoreText
                  title={STORES.new}
                  text={EMPTY}
                  path={shortPath(known.path, known.home)}
                />
              </span>
            </div>
          )}
        </div>
      )}
    </>
  );
}

const StoreText = (props: { title: string; text: string; path: string }) => (
  <>
    <b>{props.title}</b>
    {props.text && <span className="d">{props.text}</span>}
    <span className="mono">{props.path}</span>
  </>
);

function StoreOption(props: {
  id: StoreChoice;
  chosen: StoreChoice;
  /** The AI apps on another store. */
  apart: AppId[];
  send: Send;
  children: React.ReactNode;
}) {
  const { id, chosen, apart, send, children } = props;
  const warning = id === chosen && notShared(id, apart);
  return (
    <label className={id === chosen ? "opt on" : "opt"} data-id={id}>
      <input
        type="radio"
        name="store"
        value={id}
        id={`st-${id}`}
        checked={id === chosen}
        onChange={() => send({ type: "pick-store", store: id })}
      />
      <span className="oc">
        {children}
        {warning && <span className="d w">{warning}</span>}
      </span>
    </label>
  );
}

function EmbeddingStep(props: { model: ModelStep; store: State["store"] }) {
  const { model, store } = props;
  if (model.state === "absent")
    return (
      <>
        <h2>埋め込みモデル</h2>
        <p className="lead">{noModel(store)}</p>
      </>
    );
  const rows: [string, React.ReactNode][] =
    model.state === "offer" || model.state === "ready"
      ? model.rows
      : [["モデル", "bge-m3 (int8)"]];
  return (
    <>
      <h2>埋め込みモデル</h2>
      <p className="lead">
        {model.state === "ready"
          ? "埋め込みモデルはダウンロード済みです"
          : "検索語と表現が異なる記憶の検索に使用するモデルです"}
      </p>
      <div className="kv">
        {rows.map(([name, value]) => (
          <Pair name={name} key={name}>
            <span>{value}</span>
          </Pair>
        ))}
        {(model.state === "offer" || model.state === "ready") && model.dir && (
          <Pair name="保存先">
            <span className="mono" style={{ paddingTop: 2 }}>
              {model.dir}
            </span>
          </Pair>
        )}
      </div>
      {model.state === "asking" && <p className="small">確認中…</p>}
      {model.state === "later" && (
        <p className="small">
          サイズとダウンロード元はインストール後に表示し、許可するまでダウンロードしません
        </p>
      )}
      {model.state === "offer" && model.said && (
        <p className="small" lang="en">
          {model.said}
        </p>
      )}
    </>
  );
}

function Pair(props: { name: string; children: React.ReactNode }) {
  return (
    <>
      <span className="k2">{props.name}</span>
      {props.children}
    </>
  );
}

function AppsStep({ state, send }: { state: State; send: Send }) {
  const { apps } = state;
  return (
    <>
      <h2>AIアプリとの接続</h2>
      <p className="lead s">接続するAIアプリを選択します</p>
      {apps === "failed" && (
        <p className="d w">AIアプリの設定を読み込めませんでした</p>
      )}
      {typeof apps !== "string" && (
        <div className="lst">
          {APPS.map(({ id, name }) => {
            const app = apps.find((a) => a.id === id);
            if (!app) return null;
            const can = connectable(app);
            return (
              <label className={can ? "app" : "app miss"} key={id}>
                <input
                  type="checkbox"
                  id={`pk-${id}`}
                  checked={can ? state.pick[id] : app.ours}
                  disabled={!can}
                  onChange={(e) =>
                    send({ type: "pick", app: id, on: e.target.checked })
                  }
                />
                <span className="nm">
                  <b>{name}</b>
                  <span className="nt">{appNote(app)}</span>
                </span>
              </label>
            );
          })}
        </div>
      )}
    </>
  );
}

function RunStep(props: { state: State; run: Run; send: Send }) {
  const { state, run, send } = props;
  const { title, lead } = runHead(run, state.apps);
  return (
    <>
      <h2>{title}</h2>
      {lead && <p className="lead s">{lead}</p>}
      <div className="tasks">
        {rowsOf(run).map((id) => (
          <Task key={id} id={id} state={state} run={run} send={send} />
        ))}
      </div>
      <Loader run={run} />
    </>
  );
}

function Task(props: { id: RowId; state: State; run: Run; send: Send }) {
  const { id, state, run, send } = props;
  const row = run.rows[id];
  const { label, status, ok, bar, note } = rowView(id, run, state);
  const offer = id === "model" ? run.offer : null;
  const detail = row.at === "failed" ? row.problem.detail : "";
  return (
    <div className="task" id={`t-${id}`}>
      <span className="nm">
        {label}
        {note && <span className={note.warn ? "nt w" : "nt"}>{note.text}</span>}
        {detail && <span className="nt mono said">{detail}</span>}
        {offer && <span className="nt">{offerText(offer, state.store)}</span>}
      </span>
      {bar !== null && (
        <span className="pb">
          <i style={{ width: `${bar * 100}%` }} />
        </span>
      )}
      <span className={ok ? "st ok" : "st"}>{status}</span>
      {row.at === "failed" && (
        <button
          type="button"
          className="btn"
          id="b-setup-retry"
          onClick={() => send({ type: "retry" })}
        >
          再試行
        </button>
      )}
      {offer && (
        <>
          <button
            type="button"
            className="btn"
            id="b-setup-decline"
            onClick={() => send({ type: "decline" })}
          >
            ダウンロードせずに続行
          </button>
          <button
            type="button"
            className="btn p"
            id="b-setup-agree"
            onClick={() => send({ type: "agree" })}
          >
            ダウンロード
          </button>
        </>
      )}
    </div>
  );
}

export function Buttons(props: { state: State; model: ModelStep; send: Send }) {
  const { state, model, send } = props;
  const { step, run } = state;
  const done = run !== null && finished(run);
  const back = step === 2 || step === 3 || (step === 4 && canGoBack(state));
  // The way to the app's own screens, wherever the setup would otherwise hold the
  // user: before the first step, and while a run goes on or has stopped.
  const leave = step === 1 || (step === 4 && !done);
  const agrees = step === 2 && model.state === "offer";
  const next =
    step === 4
      ? "完了"
      : agrees
        ? "ダウンロードして次へ"
        : step === 3 && picked(state).length
          ? "接続して次へ"
          : "次へ";
  // Not while a choice of store is being kept, which takes a moment: a button that is
  // disabled loses the keyboard's focus. A press then does nothing.
  const waits =
    (step === 1 && state.store === "asking") ||
    (step === 2 && model.state === "asking" && !state.keeping) ||
    (step === 3 && state.apps === "asking") ||
    (step === 4 && !done);
  return (
    <div className="nav2">
      <div className="acts">
        {back && (
          <button
            type="button"
            className="btn lg b"
            id="back"
            onClick={() => send({ type: "back" })}
          >
            戻る
          </button>
        )}
        {leave && (
          <button
            type="button"
            className="btn lg b"
            id="b-setup-leave"
            onClick={() => send({ type: "leave" })}
          >
            {/* Before a run there is nothing to go on behind the app's screens. */}
            {run || state.works ? "管理画面を開く" : "後でセットアップ"}
          </button>
        )}
        {agrees && (
          <button
            type="button"
            className="btn lg b"
            id="b-setup-skip"
            onClick={({ detail }) =>
              detail <= 1 &&
              send({ type: "next", agreed: false, declined: true })
            }
          >
            ダウンロードせずに続行
          </button>
        )}
      </div>
      <button
        type="button"
        className="btn p lg"
        id="next"
        disabled={waits}
        aria-disabled={step === 2 && state.keeping ? true : undefined}
        onClick={({ detail }) => {
          // The second press of a double click would take the step that has just come,
          // which nobody has read.
          if (detail > 1) return;
          send(
            step === 4 ? { type: "finish" } : { type: "next", agreed: agrees },
          );
        }}
      >
        {next}
      </button>
    </div>
  );
}
