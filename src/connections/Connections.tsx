// The connections screen: each AI app on this computer, whether CPersona is
// connected to it, and the filter's counts. A press that takes away more than the app's
// own entry, or what cannot be got back, says so in a panel first and is done only once the
// user agrees there.

import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { Actions, type Press } from "../Actions";
import { Line } from "../icons";
import { Loading } from "../Loading";
import { APP_ONLY, again, Nothing } from "../Nothing";
import type { Remote } from "../remotes/api";
import { WORDS } from "../remotes/words";
import {
  type Action,
  APPS,
  type AppId,
  counts,
  type Filter,
  listed,
  othersText,
  type Plan,
  planLines,
  removable,
  rowView,
  stalled,
} from "./apps";
import { atPlace, type Places, placeKey } from "./places";
import type { Found } from "./status";
import "./connections.css";
import "../remotes/remotes.css";

/** The side list's counts once the apps have been looked for. */
export function filterCounts(found: Found): Record<Filter, number> | null {
  return found.state === "ready" ? counts(found.conns) : null;
}

interface Ways {
  filter: Filter;
  /** CPersona+'s own CPersona is set up and does not start. */
  damaged: boolean;
  /** Has the user choose another store. */
  onStore: () => void;
  /** Opens the setup. */
  onSetup: () => void;
  /** The registered servers; null while they are not known. */
  servers?: Remote[] | null;
  /** Shows one of them. */
  onServer?: (id: string) => void;
}

export function Connections({ found, ...ways }: { found: Found } & Ways) {
  if (found.state === "loading")
    return <Loading title="AIアプリとの接続" what="AIアプリの設定を確認中…" />;
  const title = <h1>AIアプリとの接続</h1>;
  const chooses = found.state === "ready" && !!ways.servers?.length;
  return (
    <main>
      {chooses ? (
        <div>
          {title}
          <p className="sub">{WORDS.apps.lead}</p>
        </div>
      ) : (
        title
      )}
      {found.state === "ready" ? (
        <Rows found={found} {...ways} />
      ) : (
        <div className="box">
          {found.state === "failed" ? (
            <Nothing
              line="AIアプリの設定の確認に失敗しました"
              failed
              help={again("b-conn-again", found.again)}
            />
          ) : (
            <Nothing line={APP_ONLY} />
          )}
        </div>
      )}
    </main>
  );
}

function Rows({
  found,
  filter,
  damaged,
  onStore,
  onSetup,
  servers = null,
  onServer,
}: { found: Extract<Found, { state: "ready" }> } & Ways) {
  // Whether the approval steps are shown, and whether the approval was looked for since.
  const [help, setHelp] = useState<boolean | "looked">(false);
  // The button whose press waits for the user to agree, as the row showed it, or "every"
  // for the one that disconnects all.
  const [asked, setAsked] = useState<Action | "every" | null>(null);
  // The place the user chose in a row, by its key.
  const [picked, setPicked] = useState<Partial<Record<AppId, string>>>({});
  const all = APPS.map((app, i) => {
    const c = found.conns[i];
    const plain = damaged ? stalled(c, found.notes[i]) : found.notes[i];
    const { note, places } = atPlace(c, plain, servers, picked[app.id]);
    return { app, c, note, places, view: rowView(app, c, note, places?.aim) };
  });
  const rows = all.filter(({ c }) => listed(c, filter));
  const toRemove = removable(found.conns, found.notes);

  /** Whether a row's button is the one that was pressed, and still asks the same. */
  const waits = (a: Action | null) =>
    !!a?.asks &&
    asked !== "every" &&
    a.id === asked?.id &&
    placeKey(a.to) === placeKey(asked.to) &&
    a.asks.said.join() === asked.asks?.said.join();
  const holds =
    asked === "every"
      ? toRemove.length > 0
      : all.some(({ view }) => [view.main, ...view.more].some(waits));
  // What the settings no longer hold cannot be agreed to, nor once they hold it again.
  if (asked && !holds) setAsked(null);

  return (
    <>
      <div className="box">
        {rows.length ? (
          rows.map(({ app, c, note, places, view }) => {
            const { id } = app;
            const plan =
              c.state !== "busy" && note.plan !== "asking" ? note.plan : null;
            const waiting = [view.main, ...view.more].find(waits);
            const act = ({ does, to }: Action) => {
              if (does === "help") setHelp((h) => !h);
              else if (does === "store") onStore();
              else if (does === "setup") onSetup();
              else if (does === "plan") found.ask(id);
              else if (does === "server")
                to?.kind === "remote" && onServer?.(to.id);
              else found.set(id, does, to);
            };
            const button = (a: Action): Press => ({
              id: a.id,
              label: a.label,
              primary: a.primary,
              disabled: a.disabled,
              open: a.does === "help" ? !!help : undefined,
              onPress: () => (a.asks ? setAsked(a) : act(a)),
            });
            // While a panel asks, the row's buttons are the panel's.
            const asks = plan || waiting;
            const actions = (
              <Actions
                of={app.name}
                main={!asks && view.main ? button(view.main) : null}
                more={asks ? [] : view.more.map(button)}
              />
            );
            return (
              <Fragment key={id}>
                <div className="row" data-k={`cr-${id}`}>
                  <div className="f1">
                    <div className="t">{app.name}</div>
                    <div className={view.warn ? "d w" : "d"}>{view.line}</div>
                  </div>
                  {places ? (
                    <div className="rs-end">
                      <Choose
                        id={`s-to-${id}`}
                        app={app.name}
                        places={places}
                        waits={c.state === "busy" || note.plan === "asking"}
                        onChoose={(key) =>
                          setPicked((before) => ({ ...before, [id]: key }))
                        }
                      />
                      {actions}
                    </div>
                  ) : (
                    actions
                  )}
                </div>
                {c.state === "pending" && help && (
                  <div className="help arrive" data-k="cr-help">
                    <ol>
                      <li>Codexを開き、/hooksを入力します。</li>
                      <li>CPersonaのフックを選択して承認します。</li>
                      <li>承認後に「承認を確認」を押してください。</li>
                    </ol>
                    <div>
                      <button
                        type="button"
                        className="btn"
                        id="b-approve"
                        onClick={() => {
                          found
                            .look()
                            .then(() => setHelp((h) => h && "looked"));
                        }}
                      >
                        承認を確認
                      </button>
                    </div>
                    {help === "looked" && (
                      <div className="d w" role="status">
                        CodexのCPersonaのフックが未承認です。
                      </div>
                    )}
                  </div>
                )}
                {plan && (
                  <Asking
                    k={`cr-sw-${id}`}
                    back={`[data-k="cr-${id}"] button`}
                    ok={{
                      id: `b-swok-${id}`,
                      label: "切り替える",
                      onPress: () => found.set(id, "switch"),
                    }}
                    no={{
                      id: `b-swno-${id}`,
                      onPress: () => found.cancel(id),
                    }}
                  >
                    <PlanText app={app.name} plan={plan} />
                  </Asking>
                )}
                {waiting?.asks && (
                  <Asking
                    k={`cr-ok-${id}`}
                    back={`[data-k="cr-${id}"] button`}
                    ok={{
                      id: `b-ok-${id}`,
                      label: waiting.asks.ok,
                      onPress: () => {
                        setAsked(null);
                        act(waiting);
                      },
                    }}
                    no={{ id: `b-no-${id}`, onPress: () => setAsked(null) }}
                  >
                    {waiting.asks.said.map((text) => (
                      <p key={text}>{text}</p>
                    ))}
                  </Asking>
                )}
              </Fragment>
            );
          })
        ) : (
          <Nothing line="該当するAIアプリはありません" />
        )}
      </div>
      {asked === "every" && holds ? (
        <div className="box">
          <Asking
            back="#b-dcall"
            ok={{
              id: "b-dcall-ok",
              label: "解除する",
              onPress: () => {
                setAsked(null);
                for (const id of toRemove) found.set(id, "off");
              },
            }}
            no={{ id: "b-dcall-no", onPress: () => setAsked(null) }}
          >
            <p>
              CPersona+が追加・切り替えた設定とプラグインを削除します。設定ファイルのバックアップは事前に作成され、保存済みの記憶は削除されません。
            </p>
          </Asking>
        </div>
      ) : (
        <div>
          <button
            type="button"
            className="btn"
            id="b-dcall"
            disabled={!toRemove.length}
            onClick={() => setAsked("every")}
          >
            すべての接続を解除
          </button>
        </div>
      )}
    </>
  );
}

/** Which CPersona the app of a row is to use. Nothing is changed by choosing: that takes the
 * row's button. */
function Choose({
  id,
  app,
  places,
  waits,
  onChoose,
}: {
  id: string;
  app: string;
  places: Places;
  waits: boolean;
  onChoose: (key: string) => void;
}) {
  return (
    <span className="rs-sel">
      <select
        id={id}
        aria-label={WORDS.apps.choose(app)}
        value={places.chosen}
        disabled={waits}
        onChange={(e) => onChoose(e.target.value)}
      >
        {places.all.map(({ to, name }) => (
          <option value={placeKey(to)} key={placeKey(to)}>
            {name}
          </option>
        ))}
        {/* It cannot be chosen, only left. */}
        {places.gone !== null && (
          <option value={places.gone} disabled>
            {WORDS.apps.gone}
          </option>
        )}
      </select>
      <Line d="M3.5 6 8 10.5 12.5 6" px={12} />
    </span>
  );
}

/** What a press comes to, and the buttons that agree to it or do not. The button that was
 * pressed goes while it asks, so the keyboard goes on from the panel, and from `back`, the
 * selector of what comes in its place, once the panel is gone. */
function Asking({
  k,
  back,
  ok,
  no,
  children,
}: {
  k?: string;
  back: string;
  ok: Pick<Press, "id" | "label" | "onPress">;
  no: Pick<Press, "id" | "onPress">;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The last rows are at the window's end.
    panel.current?.scrollIntoView?.({ block: "nearest" });
    panel.current?.focus({ preventScroll: true });
    return () => {
      // Not when the user went on elsewhere meanwhile.
      if (document.activeElement === document.body)
        document.querySelector<HTMLElement>(back)?.focus();
    };
  }, [back]);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for the controls of a form
    <div
      className="help arrive"
      data-k={k}
      ref={panel}
      tabIndex={-1}
      role="group"
      aria-label={ok.label}
      style={{ outline: "none" }}
    >
      {children}
      <div className="acts">
        <button type="button" className="btn p" id={ok.id} onClick={ok.onPress}>
          {ok.label}
        </button>
        <button type="button" className="btn" id={no.id} onClick={no.onPress}>
          キャンセル
        </button>
      </div>
    </div>
  );
}

function PlanText({ app, plan }: { app: string; plan: Plan }) {
  const others = othersText(plan);
  return (
    <>
      <div className="kv3">
        {planLines(plan).map(({ label, value, id }) => (
          <Fragment key={label}>
            <span className="k2">{label}</span>
            <span className={id ? "mono2" : undefined}>{value}</span>
          </Fragment>
        ))}
      </div>
      <p>
        起動方法のみを変更し、現在のCPersonaと保存済みの記憶は削除しません。
        {app}の再起動後に有効になります。
      </p>
      {others && <p>{others}</p>}
      <p>
        CPersona+が検出できない接続が同じ記録先を異なる設定で使用中の場合、切り替え後に一方の接続が拒否される場合があります。
      </p>
    </>
  );
}
