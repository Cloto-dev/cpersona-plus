// The settings screen's row for whether the store keeps its recalls in the history, the
// questions' texts with them. As the row for the list of tools it is not there where the
// service does not answer for it, or in a browser.
import type { ReactNode } from "react";
import { Actions } from "../Actions";
import { fmt } from "../format";
import { decidedBy, Row, Switch } from "./Row";
import { type Recording, readRecording } from "./recording";
import { LostRow, reset, type Setting, useStoreChoice } from "./storeChoice";

export const NAME = "想起の記録";
/** What is kept while it is on, said before it is turned on too: that the questions' texts
 * are kept is what the user decides on. */
export const KEEPS = (n: number) =>
  `オンの間、想起の質問文を新しい${fmt(n)}件まで保存します`;
export const FAILURE = "現在の設定の取得に失敗しました";
const DECIDED = decidedBy("CPERSONA_RECALL_LOG");

const RECORDING: Setting<Recording> = {
  route: "recalls",
  // The recording is told beside the rows, of which none is wanted.
  query: { kind: "all", limit: "1" },
  read: readRecording,
};

/** The row; null while there is none to show. `unset`: the first setup is not done, before
 *  which there need not be a service to ask. */
export function useRecallRecording(unset = false): ReactNode {
  const { held, lost, choosing, failed, choose, retry } =
    useStoreChoice(RECORDING);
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
  const mine = decided_by !== "server";
  return (
    <Row
      name={NAME}
      line={mine ? KEEPS(recalls_kept) : DECIDED}
      failed={failed}
      key="recalls"
    >
      <Actions
        of={NAME}
        main={null}
        more={
          mine && store_choice !== null
            ? [reset("b-recalls-reset", choosing, () => choose(null))]
            : []
        }
      />
      <Switch
        id="sw-recalls"
        label={NAME}
        on={recalls}
        disabled={!mine}
        busy={choosing}
        onPress={() => choose(!recalls)}
      />
    </Row>
  );
}
