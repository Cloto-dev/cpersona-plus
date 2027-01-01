// The settings screen's row for whether the store keeps its recalls in the history, the
// questions' texts with them. As the row for the list of tools it is not there where the
// service does not answer for it, or in a browser. Turning the recording off leaves what is
// kept, so its menu has all of that deleted, once the user agreed to it in a panel under it.
import { invoke } from "@tauri-apps/api/core";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { Actions } from "../Actions";
import { W } from "../words";
import { Confirm, Row, Switch } from "./Row";
import { type Recording, readRecording } from "./recording";
import { LostRow, reset, type Setting, useStoreChoice } from "./storeChoice";

const SAYS = W.settings.recalls;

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
          name={SAYS.name}
          failure={SAYS.lost}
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
    const now = await refresh(SAYS.notCleared);
    setClearing(now?.recalls_held ? "asked" : null);
  };
  const clear = async () => {
    const now = await change(
      (store) => invoke("store_clear_recalls", { store }),
      (left) => left.recalls_held === 0,
      SAYS.notCleared,
    );
    setClearing(now && "done");
  };

  // That the questions' texts are kept is what the user decides on, so it is said before it is
  // turned on too. Where the environment decided, it is said while they are kept.
  const keeps = SAYS.keeps(recalls_kept);
  const decided = W.settings.decidedBy("CPERSONA_RECALL_LOG");
  const kept = mine ? (
    keeps
  ) : recalls ? (
    <>
      {keeps}
      <br />
      {decided}
    </>
  ) : (
    decided
  );
  return (
    <Fragment key="recalls">
      <Row
        name={SAYS.name}
        line={clearing === "done" ? SAYS.cleared : kept}
        failed={failed}
      >
        <Actions
          of={SAYS.name}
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
                    label: SAYS.clear,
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
          label={SAYS.name}
          on={recalls}
          disabled={!mine || counting || asked}
          busy={choosing}
          onPress={() => pick(!recalls)}
        />
      </Row>
      {asked && (
        <Confirm
          asks={SAYS.clearAsks(recalls_held)}
          means={SAYS.clearMeans}
          agree={SAYS.clearAgree}
          back="b-recalls-back"
          on="b-recalls-clear-on"
          busy={choosing}
          onCancel={() => setClearing(null)}
          onAgree={clear}
        />
      )}
    </Fragment>
  );
}
