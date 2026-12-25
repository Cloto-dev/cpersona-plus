// The settings screen's row for the list of tools the store shows AI apps: whether it is
// the short one, and the store's own choice. It has no counterpart in the design prototype
// and is built from its settings rows, switch and buttons. A service from before the
// choice does not answer for it, and there is no row; nor is there one in a browser, which
// cannot make the choice. Where the list could not be read, the row says so.
//
// An AI app cannot call a tool its list does not show, so before a change to the short
// list the AI apps' instructions are looked at for the names it leaves out, and what is
// found is shown first, in a panel under the row. While the short list is in use the row
// says that there are such names, or that it could not be looked, and has a button to show
// what was found.
import { invoke } from "@tauri-apps/api/core";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { Actions } from "../Actions";
import { apiGet, asApiError } from "../api";
import { ASKING, again, HelpButton, NO_SERVICE } from "../Nothing";
import { inApp } from "../platform";
import { useShown } from "../useShown";
import { Panel, Row } from "./Row";
import { askStore } from "./store";
import {
  type Checked,
  canShorten,
  DECIDED,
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
  toolLine,
} from "./toolSurface";

/** The list, and the store it was read from. */
interface Read {
  list: ToolSurface;
  store: string;
}

/** "none" when the service does not answer for its list, as one from before the choice, or
 *  answers what this app does not know; "unreachable" when no service answers, and "failed" when one
 *  could not say. */
async function askList(): Promise<Read | "none" | "unreachable" | "failed"> {
  try {
    const list = readToolSurface(await apiGet("tool-surface"));
    if (!list) return "none";
    const store = await askStore();
    return store ? { list, store } : "failed";
  } catch (e) {
    const error = asApiError(e);
    if (error.kind === "unreachable") return "unreachable";
    return error.status === 404 ? "none" : "failed";
  }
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

const NAME = "ツールの一覧を短縮";

/** What the row says while there is no list. A service that is not used stops by itself, so
 *  that none answers is not a problem yet. */
const LOST = {
  asking: ASKING,
  unreachable: NO_SERVICE,
  failed: "ツールの一覧の状態の取得に失敗しました",
};

/** The row and what is open under it; null while there is none to show. `unset`: the first
 *  setup is not done, before which there need not be a service to ask. */
export function useToolList(unset = false): ReactNode {
  const shown = useShown();
  const [read, setRead] = useState<Read | null>(null);
  // Why the list could not be read, or that it is being read again after that.
  const [lost, setLost] = useState<keyof typeof LOST | null>(null);
  // Counts the reads the user asked for.
  const [asks, setAsks] = useState(0);
  const [choosing, setChoosing] = useState(false);
  const [failed, setFailed] = useState(false);
  // The list was changed since the user came to the row.
  const [changed, setChanged] = useState(false);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  // What was found is shown at the user's press.
  const [open, setOpen] = useState(false);
  const short = read?.list.surface === "default";
  const shortIn = short ? read.store : null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `asks` counts the retries
  useEffect(() => {
    if (!inApp || !shown) return;
    let live = true;
    setFailed(false);
    setChanged(false);
    setOpen(false);
    askList().then((answer) => {
      if (!live) return;
      setRead(typeof answer === "object" ? answer : null);
      setLost(answer === "unreachable" || answer === "failed" ? answer : null);
    });
    return () => {
      live = false;
    };
  }, [shown, asks]);

  useEffect(() => {
    if (!inApp || !shown || shortIn === null) return;
    let live = true;
    checkInstructions(shortIn).then((now) => live && setChecked(now));
    return () => {
      live = false;
    };
  }, [shown, shortIn]);

  // A pick is taken back when the window closes or the user leaves the row.
  useEffect(() => {
    if (shown) return picked?.goBack;
  }, [shown, picked]);

  if (!read && lost && !unset)
    return (
      <Row name={NAME} line={LOST[lost]} warn={lost === "failed"} key="tools">
        <HelpButton
          help={again("b-tools-again", () => {
            setLost("asking");
            setAsks((n) => n + 1);
          })}
          busy={lost === "asking"}
        />
      </Row>
    );
  if (!read) return null;
  const { list, store } = read;

  const choose = async (choice: ToolChoice | null) => {
    setChoosing(true);
    setFailed(false);
    const show = (now: Read | null) => {
      setRead(now);
      if (now && now.list.surface !== list.surface) setChanged(true);
    };
    try {
      const answer = await invoke("tool_surface_choose", { store, choice });
      const now = readToolSurface(answer);
      show(now && { list: now, store });
      setLost(now ? null : "failed");
    } catch {
      // The service may have taken the choice before it stopped answering, so what
      // holds now is read again; if that fails too, what was shown stays.
      const answer = await askList();
      const now = typeof answer === "object" ? answer : null;
      if (now) show(now);
      if (now?.store !== store || now.list.store_choice !== choice)
        setFailed(true);
    }
    setChoosing(false);
  };

  const pick = (choice: ToolChoice | null) => {
    setOpen(false);
    if (!canShorten(list, choice)) return choose(choice);
    setChecked(null);
    setFailed(false);
    const step = pickShort({
      check: () => checkInstructions(store),
      show: setChecked,
      close: () => setPicked(null),
      send: () => choose(choice),
    });
    setPicked({ ...step, choice });
  };

  const mine = storeDecides(list);
  const waits = choosing || picked !== null;
  const said = checked && saidOf(checked);
  const { line, warn, details } = toolLine(list, said, changed);
  // Beside a failure the button would read as leading to what failed.
  const offers = details && !failed;
  return (
    <Fragment key="tools">
      <Row name={NAME} line={line} warn={warn} failed={failed}>
        <Actions
          of={NAME}
          main={
            offers
              ? {
                  label: "詳細",
                  id: "b-tools-said",
                  open,
                  onPress: () => setOpen((o) => !o),
                }
              : null
          }
          more={
            mine && list.store_choice !== null
              ? [
                  {
                    label: "初期設定に戻す",
                    id: "b-tools-reset",
                    disabled: waits,
                    onPress: () => pick(null),
                  },
                ]
              : []
          }
        />
        <button
          type="button"
          className="sw"
          role="switch"
          id="sw-tools"
          aria-checked={short}
          aria-label={NAME}
          disabled={!mine || waits}
          onClick={() => pick(otherList(list))}
        >
          <i />
        </button>
      </Row>
      {(picked || (offers && open)) && (
        <Found said={said} picked={picked} fixed={!mine} />
      )}
    </Fragment>
  );
}

/** How long a check may take before the panel says that it runs. */
const SAY_IT_RUNS_MS = 500;

/** What the check found, or that it still runs, which a short check never shows. With a
 *  pick it asks whether to make the change. */
function Found({
  said,
  picked,
  fixed,
}: {
  said: Said | null;
  picked: Picked | null;
  /** The switch cannot be used, which the row's line does not say beside what was found. */
  fixed: boolean;
}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SAY_IT_RUNS_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!said && !slow) return null;
  return (
    <Panel focus={picked !== null}>
      <div role="status">
        <div className={said?.warn ? "w" : undefined}>
          {said ? said.title : "指示ファイルを確認中…"}
        </div>
        {said?.reason && <div className="said">{said.reason}</div>}
        {said?.apps.map(({ name, names }) => (
          <div className="path" key={name}>
            {name}:{" "}
            {names ? (
              <span className="mono2">{names.join("、")}</span>
            ) : (
              <span className="w">読み取り不可</span>
            )}
          </div>
        ))}
      </div>
      {said && (
        <p>
          短い一覧にないツールは名前で呼び出せません。read_ops、write_ops、destructive_opsの呼び出しに変更してください。
        </p>
      )}
      {said?.about && <p>{said.about}</p>}
      {fixed && <p>{DECIDED}。</p>}
      {picked && (
        <div className="btns">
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
    </Panel>
  );
}
