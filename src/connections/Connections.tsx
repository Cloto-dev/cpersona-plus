// The connections screen: each AI app on this computer, whether CPersona is
// connected to it, and the filter's counts, as the design prototype draws them.
// Connecting and disconnecting are not offered yet: their buttons are drawn,
// disabled, where the prototype draws them.
import { useState } from "react";
import { APPS, type Conn, counts, type Filter, listed, rowView } from "./apps";
import type { Found } from "./status";
import "./connections.css";

/** The side list's counts once the apps have been looked for. */
export function filterCounts(found: Found): Record<Filter, number> | null {
  return found.state === "ready" ? counts(found.conns) : null;
}

export function Connections({
  found,
  filter,
}: {
  found: Found;
  filter: string;
}) {
  const [help, setHelp] = useState(false);
  if (found.state === "loading") return <main />;
  // Outside the desktop app, or when the apps could not be looked for, only
  // the title is shown.
  if (found.state !== "ready")
    return (
      <main>
        <h1>AIアプリとの接続</h1>
      </main>
    );
  const rows = APPS.map((app, i): [(typeof APPS)[number], Conn] => [
    app,
    found.conns[i],
  ]).filter(([, c]) => listed(c, filter));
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
          rows.map(([app, c]) => {
            const v = rowView(app, c, help);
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
                      disabled={a.disabled || a.does !== "help"}
                      onClick={
                        a.does === "help" ? () => setHelp((h) => !h) : undefined
                      }
                    >
                      {a.label}
                    </button>
                  ))}
                </div>
              </div>,
              c.state === "pending" && help && (
                <div className="help arrive" data-k="cr-help" key="cr-help">
                  <ol>
                    <li>Codexを開き、/hooks を入力します。</li>
                    <li>CPersonaのフックを選んで承認します。</li>
                    <li>承認したら、下のボタンを押します。</li>
                  </ol>
                  <div>
                    <button
                      type="button"
                      className="btn"
                      id="b-approve"
                      disabled
                    >
                      承認を確認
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
        <button type="button" className="btn" id="b-dcall" disabled>
          すべての接続を解除
        </button>
        <span>
          CPersona+が追加した行のみ削除されます。設定を書き換える前に、元の設定のバックアップが作成されます。
        </span>
      </div>
    </main>
  );
}
