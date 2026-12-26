// What the screen of a server and the one that adds one share.
import { type ReactNode, useEffect, useRef } from "react";
import { usePassedFocus } from "../passFocus";
import { W } from "../words";
import type { RemoteError } from "./api";
import { errorDetails, errorText } from "./words";

/** A button that can go with its own press, and then hands the keyboard on. While `busy` it
 * waits and keeps the keyboard. */
export function Button(props: {
  id: string;
  children: ReactNode;
  primary?: boolean;
  busy?: boolean;
  /** It sends the form it is in. */
  submit?: boolean;
  onPress?: () => void;
}) {
  const { busy, submit } = props;
  return (
    <button
      ref={usePassedFocus<HTMLButtonElement>()}
      type={submit ? "submit" : "button"}
      className={props.primary ? "btn p" : "btn"}
      id={props.id}
      aria-disabled={busy || undefined}
      onClick={busy ? undefined : props.onPress}
    >
      {props.children}
    </button>
  );
}

/** What went wrong, and what to do then; the app's own words for it are there to unfold. */
export function Failure({ error, id }: { error: RemoteError; id?: string }) {
  const details = errorDetails(error);
  return (
    <div className="rs-failed" role="alert">
      <p className="d w" id={id}>
        {errorText(error)}
      </p>
      {details && (
        <details>
          <summary>{W.remotes.details}</summary>
          <p className="mono" lang="en">
            {details}
          </p>
        </details>
      )}
    </div>
  );
}

/** A line of a table of facts; none where there is no value. */
export function Fact(props: {
  name: string;
  id?: boolean;
  children: ReactNode;
}) {
  if (!props.children) return null;
  return (
    <>
      <span className="k2">{props.name}</span>
      <span className={props.id ? "mono2 rs-any" : "rs-any"}>
        {props.children}
      </span>
    </>
  );
}

/** Whether what a component asked for is still wanted as the answer comes: not once it is
 * gone, nor once `drop` was called or something was asked for after it. */
export function useAsks() {
  const now = useRef({ live: true, n: 0 });
  useEffect(() => {
    const { current } = now;
    current.live = true;
    return () => {
      current.live = false;
    };
  }, []);
  return {
    next: () => {
      const { current } = now;
      const mine = ++current.n;
      return () => current.live && mine === current.n;
    },
    drop: () => {
      now.current.n++;
    },
  };
}
