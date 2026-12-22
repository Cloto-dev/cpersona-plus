// The settings screen's box for the list of tools the store shows AI apps: which list
// it is, what decided it, and the store's own choice. It has no counterpart in the
// design prototype and is built from its settings rows, switch and buttons. A service
// from before the choice does not answer for it, and there is no box.
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { type ApiError, apiGet, asApiError } from "../api";
import { inApp } from "../platform";
import { shortPath } from "../process/data";
import { useShown } from "../useShown";
import { askHome, askStore } from "./store";
import {
  decidedText,
  otherList,
  readToolSurface,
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

export function ToolList() {
  const shown = useShown();
  const [read, setRead] = useState<Read | null>(null);
  const [home, setHome] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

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

  const short = list.surface === "default";
  const mine = storeDecides(list);
  return (
    <div className="box">
      <div className="srow">
        <div className="f1">
          <div>短いツール一覧を使用する</div>
          <div className="d">
            AIアプリに表示するツールを、よく使用するものに絞ります。ほかのツールも引き続き使用できます。ツールの定義のサイズは、すべて表示する場合の約3分の1です。変更は次のセッションから反映されます。
          </div>
        </div>
        {inApp && (
          <button
            type="button"
            className="sw"
            role="switch"
            id="sw-tools"
            aria-checked={short}
            aria-label="短いツール一覧を使用する"
            disabled={!mine || choosing}
            onClick={() => choose(otherList(list))}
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
            disabled={choosing}
            onClick={() => choose(null)}
          >
            初期設定に戻す
          </button>
        )}
      </div>
    </div>
  );
}
