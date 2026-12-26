// What the pages that a row opens share: the way back at their top, and what stands in the
// place of what is read.
import { type ReactNode, useEffect, useRef } from "react";
import { Chevron } from "./icons";

export const Back = (props: {
  id: string;
  onPress: () => void;
  children: ReactNode;
}) => (
  <button
    type="button"
    className="pg-back"
    id={props.id}
    onClick={props.onPress}
  >
    <Chevron to="left" />
    {props.children}
  </button>
);

/** A part of a page while it is read, which most are at once, and when it cannot be. */
export const Reading = (props: {
  /** Reads it again; null while it is read. */
  failed: (() => void) | null;
  id: string;
  says: { loading: string; failed: string; again: string };
}) =>
  props.failed ? (
    <p className="pg-line" role="alert">
      {props.says.failed}
      <button
        type="button"
        className="btn"
        id={props.id}
        onClick={props.failed}
      >
        {props.says.again}
      </button>
    </p>
  ) : (
    <p className="pg-line pg-late" role="status">
      {props.says.loading}
    </p>
  );

/** The ref for what takes the keyboard as a page opens, since what it was on is gone. */
export function useTakenFocus<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  return ref;
}
