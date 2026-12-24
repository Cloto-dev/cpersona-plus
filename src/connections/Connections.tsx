// The connections screen: each AI app on this computer, whether CPersona is
// connected to it, and the filter's counts, as the design prototype draws them.

import { Fragment, useState } from "react";
import { Loading } from "../Loading";
import {
  type Action,
  APPS,
  counts,
  type Filter,
  listed,
  othersText,
  planLines,
  removable,
  rowView,
  stalled,
} from "./apps";
import type { Found } from "./status";
import "./connections.css";

/** Brings what a switch does into view when it opens, as the last rows are at the
 * window's end. Declared here so that it runs only then, not at every drawing. */
const intoView = (panel: HTMLElement | null) =>
  panel?.scrollIntoView({ block: "nearest" });

/** The side list's counts once the apps have been looked for. */
export function filterCounts(found: Found): Record<Filter, number> | null {
  return found.state === "ready" ? counts(found.conns) : null;
}

export function Connections({
  found,
  filter,
  damaged,
  onStore,
}: {
  found: Found;
  filter: string;
  /** CPersona+'s own CPersona is set up and does not start. */
  damaged: boolean;
  /** Has the user choose another store. */
  onStore: () => void;
}) {
  // Whether the approval steps are shown, and whether the approval was looked for since.
  const [help, setHelp] = useState<boolean | "looked">(false);
  if (found.state === "loading")
    return <Loading title="AIアプリとの接続" what="AIアプリの設定を確認中…" />;
  // Outside the desktop app, or when the apps could not be looked for, only
  // the title is shown.
  if (found.state !== "ready")
    return (
      <main>
        <h1>AIアプリとの接続</h1>
      </main>
    );
  const all = APPS.map((app, i) => ({
    app,
    c: found.conns[i],
    note: damaged ? stalled(found.conns[i], found.notes[i]) : found.notes[i],
  }));
  const rows = all.filter(({ c }) => listed(c, filter));
  const toRemove = removable(found.conns, found.notes);
  return (
    <main>
      <div>
        <h1>AIアプリとの接続</h1>
        <p className="sub">
          AIアプリを接続すると、対象アプリの設定にCPersona用の設定が1行追加されます。
        </p>
      </div>
      <div className="box">
        {rows.length ? (
          rows.map(({ app, c, note }) => {
            const v = rowView(app, c, !!help, note);
            const plan =
              c.state !== "busy" && note.plan !== "asking" ? note.plan : null;
            const others = plan && othersText(plan);
            const press = (does: Action["does"]) => {
              if (does === "help") setHelp((h) => !h);
              else if (does === "store") onStore();
              else if (does === "plan") found.ask(app.id);
              else found.set(app.id, does);
            };
            return [
              <div className="row" data-k={`cr-${app.id}`} key={app.id}>
                <div className="f1">
                  <div className="t">{app.name}</div>
                  <div className={v.warn ? "d w" : "d"}>{v.description}</div>
                </div>
                <div className="s">{v.status}</div>
                <div className="acts">
                  {v.actions.map((a) => (
                    <button
                      type="button"
                      className={a.primary ? "btn p" : "btn"}
                      id={a.id}
                      key={a.id}
                      disabled={a.disabled}
                      onClick={() => press(a.does)}
                    >
                      {a.label}
                    </button>
                  ))}
                </div>
              </div>,
              c.state === "pending" && help && (
                <div className="help arrive" data-k="cr-help" key="cr-help">
                  <ol>
                    <li>Codexを開き、/hooksを入力します。</li>
                    <li>CPersonaのフックを選択して承認します。</li>
                    <li>承認後、下のボタンを押します。</li>
                  </ol>
                  <div>
                    <button
                      type="button"
                      className="btn"
                      id="b-approve"
                      onClick={() => {
                        found.look().then(() => setHelp((h) => h && "looked"));
                      }}
                    >
                      承認を確認
                    </button>
                  </div>
                  {help === "looked" && (
                    <div className="d w" role="status">
                      Codexのフックは未承認です。
                    </div>
                  )}
                </div>
              ),
              plan && (
                <div
                  className="help arrive"
                  data-k={`cr-sw-${app.id}`}
                  key={`cr-sw-${app.id}`}
                  ref={intoView}
                >
                  <div className="kv3">
                    {planLines(plan).map(({ label, value, id }) => (
                      <Fragment key={label}>
                        <span className="k2">{label}</span>
                        <span className={id ? "mono2" : undefined}>
                          {value}
                        </span>
                      </Fragment>
                    ))}
                  </div>
                  <p>
                    設定ファイルのバックアップが作成され、この設定の起動方法のみが書き換えられます。記録先は変更されず、現在のCPersonaと保存済みの記憶は削除されません。
                    {app.name}を再起動すると、切り替えが有効になります。
                  </p>
                  {others && <p>{others}</p>}
                  <p>
                    アプリが確認できない設定やプログラムが同じ記録先を別の設定で使用している場合、切り替え後にCPersonaがどちらか一方の接続を拒否する場合があります。
                  </p>
                  <div className="acts">
                    <button
                      type="button"
                      className="btn p"
                      id={`b-swok-${app.id}`}
                      onClick={() => found.set(app.id, "switch")}
                    >
                      切り替える
                    </button>
                    <button
                      type="button"
                      className="btn"
                      id={`b-swno-${app.id}`}
                      onClick={() => found.cancel(app.id)}
                    >
                      キャンセル
                    </button>
                  </div>
                </div>
              ),
            ];
          })
        ) : (
          <div className="row">
            <span className="d">該当するAIアプリはありません。</span>
          </div>
        )}
      </div>
      <div className="foot2">
        <button
          type="button"
          className="btn"
          id="b-dcall"
          disabled={!toRemove.length}
          onClick={() => {
            for (const id of toRemove) found.set(id, "off");
          }}
        >
          すべての接続を解除
        </button>
        <span>
          削除されるのはCPersona+が追加したMCPの設定、切り替えたMCPの設定、CPersona+のプラグインのみです。書き換え前に元の設定のバックアップが作成されます。
        </span>
      </div>
    </main>
  );
}
