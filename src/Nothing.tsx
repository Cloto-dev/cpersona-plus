// What stands where a screen or a box has nothing to show: one line that says what is not
// there, or that it could not be read, and one button for what helps, where something does.
// A blank place would leave the user to guess which of the two it is.
import { usePassedFocus } from "./passFocus";

export interface Help {
  id: string;
  label: string;
  onPress: () => void;
}

export const AGAIN = "再読み込み";
/** The button that reads again what could not be read. */
export const again = (id: string, onPress: () => void): Help => ({
  id,
  label: AGAIN,
  onPress,
});

export const ASKING = "確認中…";
export const NO_SERVICE = "CPersonaサービスに接続できません";
/** Outside the desktop app there is no process to ask. */
export const APP_ONLY = "この画面はCPersona+アプリでのみ使用できます";

/** While `busy` it stays where it is and does nothing. It is not `disabled`, as that would
 *  take the keyboard from it. */
export function HelpButton({ help, busy }: { help: Help; busy?: boolean }) {
  return (
    <button
      ref={usePassedFocus<HTMLButtonElement>()}
      type="button"
      className="btn"
      id={help.id}
      aria-disabled={busy || undefined}
      onClick={busy ? undefined : help.onPress}
    >
      {help.label}
    </button>
  );
}

/** A row of a box. */
export function Nothing({
  line,
  failed = false,
  busy = false,
  help,
}: {
  line: string;
  /** It could not be read, rather than not being there. */
  failed?: boolean;
  /** What the button asks for is on its way, which the line then says. */
  busy?: boolean;
  help?: Help;
}) {
  const warns = failed && !busy;
  return (
    <div className="row" ref={usePassedFocus<HTMLDivElement>()}>
      <div
        className={warns ? "d w f1" : "d f1"}
        role={warns ? "alert" : undefined}
      >
        {busy ? ASKING : line}
      </div>
      {help && <HelpButton help={help} busy={busy} />}
    </div>
  );
}

/** How the end of a list stands whose next page could not be read: "again" while that page
 *  is asked for once more. */
export type CutAt = boolean | "again";

/** The end of a list whose next page could not be read, which else would pass for all of it. */
export const Cut = (props: { id: string; cut: CutAt; onAgain: () => void }) => (
  <Nothing
    line="続きの読み込みに失敗しました"
    failed
    busy={props.cut === "again"}
    help={again(props.id, props.onAgain)}
  />
);
