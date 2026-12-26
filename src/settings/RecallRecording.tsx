// The settings screen's row for whether the store keeps its recalls in the history, the
// questions' texts with them. As the row for the list of tools it is not there where the
// service does not answer for it, or in a browser. Turning the recording off leaves what is
// kept, so its menu has all of that deleted, once the user agreed to it in a panel under it.
import { invoke } from "@tauri-apps/api/core";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { Actions } from "../Actions";
import { fmt } from "../format";
import { decidedBy, Panel, Row, Switch } from "./Row";
import { type Recording, readRecording } from "./recording";
import { LostRow, reset, type Setting, useStoreChoice } from "./storeChoice";

export const NAME = "想起の記録";
/** What is kept while it is on, said before it is turned on too: that the questions' texts
 * are kept is what the user decides on. */
export const KEEPS = (n: number) =>
  `オンの間、想起の質問文を新しい${fmt(n)}件まで保存します`;
export const FAILURE = "現在の設定の取得に失敗しました";
const DECIDED = decidedBy("CPERSONA_RECALL_LOG");

export const CLEAR = "想起の記録をすべて削除";
export const ASKS = (n: number) =>
  `質問文を含む保存済みの想起の記録${fmt(n)}件をすべて削除しますか？`;
export const FINAL = "削除後は復元できません。記憶と書き込みの履歴は対象外です";
export const AGREE = "削除";
export const CLEARED = "想起の記録をすべて削除しました";
export const NOT_CLEARED = "想起の記録を削除できませんでした";

const RECORDING: Setting<Recording> = {
  route: "recalls",
  // The recording is told beside the rows, of which none is wanted.
  query: { kind: "all", limit: "1" },
  read: readRecording,
};

/** The row; null while there is none to show. `unset`: the first setup is not done, before
 *  which there need not be a service to ask. */
export function useRecallRecording(unset = false): ReactNode {
  const {
    shown,
    held,
    lost,
    choosing,
    failed,
    choose,
    change,
    refresh,
    forget,
    retry,
  } = useStoreChoice(RECORDING);
  // How far the user is with deleting what is kept; "counting" until the question can say
  // how much that is.
  const [clearing, setClearing] = useState<
    "counting" | "asked" | "done" | null
  >(null);
  useEffect(() => {
    if (!shown) setClearing(null);
  }, [shown]);

  if (!held)
    return (
      lost &&
      !unset && (
        <LostRow
          name={NAME}
          failure={FAILURE}
          lost={lost}
          id="b-recalls-again"
          onAgain={retry}
          key="recalls"
        />
      )
    );
  const { recalls, decided_by, store_choice, recalls_kept } = held.now;
  const { recalls_held = 0 } = held.now;
  const mine = decided_by !== "server";
  const asked = clearing === "asked";
  const counting = clearing === "counting";
  const waits = choosing || counting || asked;

  const pick = (choice: boolean | null) => {
    setClearing(null);
    choose(choice);
  };
  // AI apps go on recording while the row is shown, so what is kept is counted again before
  // the user agrees to lose it.
  const ask = async () => {
    forget();
    setClearing("counting");
    const now = await refresh(NOT_CLEARED);
    setClearing(now?.recalls_held ? "asked" : null);
  };
  const clear = async () => {
    const now = await change(
      (store) => invoke("store_clear_recalls", { store }),
      (left) => left.recalls_held === 0,
      NOT_CLEARED,
    );
    setClearing(now && "done");
  };

  const kept = mine ? KEEPS(recalls_kept) : DECIDED;
  return (
    <Fragment key="recalls">
      <Row
        name={NAME}
        line={clearing === "done" ? CLEARED : kept}
        failed={failed}
      >
        <Actions
          of={NAME}
          main={null}
          // There can be something to delete by now.
          onMenu={() => !waits && refresh()}
          more={[
            ...(mine && store_choice !== null
              ? [reset("b-recalls-reset", waits, () => pick(null))]
              : []),
            // What is kept is there to delete whatever decides the recording.
            ...(recalls_held > 0
              ? [
                  {
                    label: CLEAR,
                    id: "b-recalls-clear",
                    disabled: waits,
                    onPress: ask,
                  },
                ]
              : []),
          ]}
        />
        <Switch
          id="sw-recalls"
          label={NAME}
          on={recalls}
          disabled={!mine || counting || asked}
          busy={choosing}
          onPress={() => pick(!recalls)}
        />
      </Row>
      {asked && (
        <Confirm
          held={recalls_held}
          busy={choosing}
          onCancel={() => setClearing(null)}
          onAgree={clear}
        />
      )}
    </Fragment>
  );
}

/** Asks before what is kept is deleted, and stays until that is done: its buttons then wait
 *  and keep the keyboard. */
function Confirm(props: {
  held: number;
  busy: boolean;
  onCancel: () => void;
  onAgree: () => void;
}) {
  const { busy } = props;
  return (
    <Panel focus>
      <div>{ASKS(props.held)}</div>
      <p>{FINAL}</p>
      <div className="btns">
        <button
          type="button"
          className="btn"
          id="b-recalls-back"
          aria-disabled={busy || undefined}
          onClick={busy ? undefined : props.onCancel}
        >
          キャンセル
        </button>
        <button
          type="button"
          className="btn p"
          id="b-recalls-clear-on"
          aria-disabled={busy || undefined}
          onClick={busy ? undefined : props.onAgree}
        >
          {AGREE}
        </button>
      </div>
    </Panel>
  );
}
