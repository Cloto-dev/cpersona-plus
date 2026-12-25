// What the settings' sections are built from: a group of rows under its heading, a row
// with one line under its name, and the panel that opens under a row.
import { type ReactNode, useEffect } from "react";
import { useLentFocus } from "../passFocus";

export function Group(props: { title: string; children: ReactNode }) {
  return (
    <div>
      <h2 className="gsh">{props.title}</h2>
      <div className="box">{props.children}</div>
    </div>
  );
}

export function Row({
  name,
  line,
  warn,
  failed,
  children,
}: {
  name: string;
  line?: ReactNode;
  /** The line is a problem. */
  warn?: boolean;
  /** The last change did not take hold, which is said in place of the line; the words where
   *  it was not one of the setting. */
  failed?: boolean | string;
  /** What can be done with the row. */
  children?: ReactNode;
}) {
  return (
    <div className="srow">
      <div className="f1">
        <div>{name}</div>
        {/* A line of its own, not the other one changed: a screen reader then says it. */}
        {failed ? (
          <div className="d w" role="alert" key="failed">
            {failed === true ? "設定の変更に失敗しました" : failed}
          </div>
        ) : (
          line && <div className={warn ? "d w path" : "d path"}>{line}</div>
        )}
      </div>
      {children}
    </div>
  );
}

/** Why a row's switch cannot be used. */
export const decidedBy = (variable: string) =>
  `環境変数${variable}で指定済みのため変更できません`;

/** The switch at the end of a row. */
export function Switch(props: {
  id: string;
  /** What it switches, for who does not see the row. */
  label: string;
  on: boolean;
  disabled?: boolean;
  /** What it was pressed for is on its way. It keeps the keyboard then, which `disabled`
   *  would take from it. */
  busy?: boolean;
  onPress: () => void;
}) {
  return (
    <button
      type="button"
      className="sw"
      role="switch"
      id={props.id}
      aria-checked={props.on}
      aria-label={props.label}
      aria-disabled={props.busy || undefined}
      disabled={props.disabled}
      onClick={props.busy ? undefined : props.onPress}
    >
      <i />
    </button>
  );
}

/** Comes into view as it opens, as the last rows are at the window's end. */
export function Panel(props: {
  /** What opened it can no longer be pressed, so the keyboard goes on from here. */
  focus?: boolean;
  children: ReactNode;
}) {
  const { focus } = props;
  const panel = useLentFocus<HTMLDivElement>(focus);
  useEffect(() => {
    if (!focus) panel.current?.scrollIntoView?.({ block: "nearest" });
  }, [focus, panel]);
  return (
    <div
      className="help arrive"
      ref={panel}
      tabIndex={-1}
      style={{ outline: "none" }}
    >
      {props.children}
    </div>
  );
}

/** Asks before what a press would do, under the row it is for. It can stay until that is
 *  done: its buttons then wait and keep the keyboard. */
export function Confirm(props: {
  asks: string;
  /** What follows from it. */
  means: string;
  agree: string;
  /** The ids of its two buttons. */
  back: string;
  on: string;
  busy?: boolean;
  onCancel: () => void;
  onAgree: () => void;
}) {
  const { busy } = props;
  return (
    <Panel focus>
      <div>{props.asks}</div>
      <p>{props.means}</p>
      <div className="btns">
        <button
          type="button"
          className="btn"
          id={props.back}
          aria-disabled={busy || undefined}
          onClick={busy ? undefined : props.onCancel}
        >
          キャンセル
        </button>
        <button
          type="button"
          className="btn p"
          id={props.on}
          aria-disabled={busy || undefined}
          onClick={busy ? undefined : props.onAgree}
        >
          {props.agree}
        </button>
      </div>
    </Panel>
  );
}
