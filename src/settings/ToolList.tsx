// The settings screen's box for the list of tools the store shows AI apps: which list
// it is, what decided it, and the store's own choice. It has no counterpart in the
// design prototype and is built from its settings rows, switch and buttons. A service
// from before the choice does not answer for it, and there is no box.
//
// An AI app cannot call a tool its list does not show, so before a change to the short
// list the AI apps' instructions are looked at for the names it leaves out, and what is
// found is shown first. While the short list is in use the same row shows it.
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { type ApiError, apiGet, asApiError } from "../api";
import { inApp } from "../platform";
import { shortPath } from "../process/data";
import { useShown } from "../useShown";
import { askHome, askStore } from "./store";
import {
  type Checked,
  canShorten,
  decidedText,
  type Instructions,
  otherList,
  type Pick,
  pickShort,
  readToolSurface,
  type Said,
  saidOf,
  storeDecides,
  type ToolChoice,
  type ToolSurface,
} from "./toolSurface";

/** The list, and the store it was read from. */
interface Read {
  list: ToolSurface;
  store: string;
}

/** Null when the service does not answer for its list, or cannot be reached. */
async function askList(): Promise<Read | null> {
  const list = readToolSurface(await apiGet("tool-surface").catch(() => null));
  const store = list && (await askStore());
  return store ? { list, store } : null;
}

/** Looks at the AI apps' instructions, for the names `store`'s short list leaves out. */
const checkInstructions = (store: string): Promise<Checked> =>
  invoke<Instructions[]>("tool_surface_instructions", { store }).then(
    (apps) => ({ apps }),
    (e) => ({ failed: asApiError(e) }),
  );

/** A pick that is open, and the change it is for. */
interface Picked extends Pick {
  choice: ToolChoice | null;
}

export function ToolList() {
  const shown = useShown();
  const [read, setRead] = useState<Read | null>(null);
  const [home, setHome] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const short = read?.list.surface === "default";
  const shortIn = short ? read.store : null;

  useEffect(() => {
    if (!shown) return;
    let live = true;
    setError(null);
    askHome().then((h) => live && setHome(h));
    askList().then((answer) => live && setRead(answer));
    return () => {
      live = false;
    };
  }, [shown]);

  useEffect(() => {
    if (!inApp || !shown || shortIn === null) return;
    let live = true;
    checkInstructions(shortIn).then((now) => live && setChecked(now));
    return () => {
      live = false;
    };
  }, [shown, shortIn]);

  // A pick is taken back when the window closes or the user leaves the box.
  useEffect(() => {
    if (shown) return picked?.goBack;
  }, [shown, picked]);

  if (!read) return null;
  const { list, store } = read;

  const choose = async (choice: ToolChoice | null) => {
    setChoosing(true);
    setError(null);
    try {
      const answer = await invoke("tool_surface_choose", { store, choice });
      const now = readToolSurface(answer);
      setRead(now && { list: now, store });
    } catch (e) {
      // The service may have taken the choice before it stopped answering, so what
      // holds now is read again; if that fails too, what was shown stays.
      const now = await askList();
      if (now) setRead(now);
      if (now?.store !== store || now.list.store_choice !== choice)
        setError(asApiError(e));
    }
    setChoosing(false);
  };

  const pick = (choice: ToolChoice | null) => {
    if (!canShorten(list, choice)) return choose(choice);
    setChecked(null);
    setError(null);
    const step = pickShort({
      check: () => checkInstructions(store),
      show: setChecked,
      close: () => setPicked(null),
      send: () => choose(choice),
    });
    setPicked({ ...step, choice });
  };

  const mine = storeDecides(list);
  const said = checked && saidOf(checked);
  return (
    <div className="box">
      <div className="srow">
        <div className="f1">
          <div>短いツール一覧を使用する</div>
          <div className="d">
            AIアプリに表示するツールを、よく使用するものに絞ります。ほかのツールも引き続き使用できます。ツールの定義のサイズは、すべて表示する場合の約3分の1です。変更は次のセッションから反映されます。
          </div>
          {inApp && mine && !short && (
            <div className="d">
              短い一覧に変更する前に、AIアプリの指示ファイル(CLAUDE.md、AGENTS.mdなど)で、短い一覧にないツールの名前が使用されていないかを確認します。ほかのファイルに分けた指示と、プロジェクトごとの指示ファイルは確認しません。
            </div>
          )}
        </div>
        {inApp && (
          <button
            type="button"
            className="sw"
            role="switch"
            id="sw-tools"
            aria-checked={short}
            aria-label="短いツール一覧を使用する"
            disabled={!mine || choosing || picked !== null}
            onClick={() => pick(otherList(list))}
          >
            <i />
          </button>
        )}
      </div>
      <div className="srow">
        <div className="f1">
          <div>現在の一覧:{short ? "短い一覧" : "すべてのツール"}</div>
          <div className="d path">
            {mine && (
              <>
                {"記録先 "}
                <span className="mono2">{shortPath(store, home)}</span>{" "}
              </>
            )}
            {decidedText(list.decided_by)}
          </div>
          {error && (
            <div className="d w said" role="alert">
              変更できませんでした。
              {error.kind === "unreachable"
                ? "CPersonaサービスに接続できません。"
                : `エラー内容: ${error.message}`}
            </div>
          )}
        </div>
        {inApp && mine && list.store_choice !== null && (
          <button
            type="button"
            className="btn"
            id="b-tools-reset"
            disabled={choosing || picked !== null}
            onClick={() => pick(null)}
          >
            初期設定に戻す
          </button>
        )}
      </div>
      {(picked || (said && (short || choosing))) && (
        <Found said={said} picked={picked} />
      )}
    </div>
  );
}

/** How long a check may take before the box says that it runs. */
const SAY_IT_RUNS_MS = 500;

/** What the check found, or that it still runs, which a short check never shows. With a
 *  pick it asks whether to make the change. */
function Found({ said, picked }: { said: Said | null; picked: Picked | null }) {
  const row = useRef<HTMLDivElement>(null);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SAY_IT_RUNS_MS);
    return () => clearTimeout(timer);
  }, []);
  const open = said !== null || slow;
  const asks = picked !== null;
  // The switch that opened this is disabled now, so the keyboard goes on from here.
  useEffect(() => {
    if (open && asks) row.current?.focus();
  }, [open, asks]);
  if (!open) return null;
  return (
    <div className="srow" ref={row} tabIndex={-1} style={{ outline: "none" }}>
      <div className="f1">
        <div role="status">
          <div className={said?.warn ? "w" : undefined}>
            {said ? said.title : "AIアプリの指示ファイルを確認しています…"}
          </div>
          {said?.reason && <div className="d said">{said.reason}</div>}
          {said?.apps.map(({ name, names }) => (
            <div className="d path" key={name}>
              {name}:
              {names ? (
                <span className="mono2">{names.join("、")}</span>
              ) : (
                <span className="w">読み取れませんでした</span>
              )}
            </div>
          ))}
          {said && (
            <>
              <div className="d" style={{ marginTop: 8 }}>
                短い一覧にないツールを名前で直接呼び出す指示は、短い一覧では動作しません。該当する場合は、CPersonaのread_ops、write_ops、destructive_opsのいずれかを使用する指示に変更してください。
              </div>
              {said.about && <div className="d">{said.about}</div>}
            </>
          )}
        </div>
        {picked && (
          <div className="btns" style={{ marginTop: 12 }}>
            <button
              type="button"
              className="btn"
              id="b-tools-back"
              onClick={picked.goBack}
            >
              キャンセル
            </button>
            <button
              type="button"
              className="btn p"
              id="b-tools-on"
              onClick={picked.goOn}
            >
              {picked.choice === null ? "初期設定に戻す" : "短い一覧に変更"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
