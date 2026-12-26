// What the store's owner can choose from the settings screen, as its rows share it: the
// setting is read with the store it holds for, a change goes to that same store, and a
// setting that could not be read is asked for again at a press.
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { apiGet, asApiError } from "../api";
import { ASKING, again, HelpButton, NO_SERVICE } from "../Nothing";
import { inApp } from "../platform";
import { useShown } from "../useShown";
import { W } from "../words";
import { Row } from "./Row";
import { askStore } from "./store";

export interface Setting<T> {
  /** Where the service answers for it and takes a choice; the store_choose command takes
   *  only the ones it knows. */
  route: "tool-surface" | "recalls";
  query?: Record<string, string>;
  /** Reads the service's answer, to a question as to a choice; null when it is not one this
   *  app knows, about which nothing true could be said. */
  read: (answer: unknown) => T | null;
}

/** The setting, and the store it was read from. */
interface Held<T> {
  now: T;
  store: string;
}

/** Why there is no setting to show; "asking" when it is read again after that. */
export type Lost = "asking" | "unreachable" | "failed";

/** "none" when the service does not answer for the setting, as one from before the choice,
 *  or answers what this app does not know; "unreachable" when no service answers, and
 *  "failed" when one could not say. */
async function ask<T>({
  route,
  query,
  read,
}: Setting<T>): Promise<Held<T> | "none" | "unreachable" | "failed"> {
  try {
    const now = read(await apiGet(route, query));
    if (!now) return "none";
    const store = await askStore();
    return store ? { now, store } : "failed";
  } catch (e) {
    const error = asApiError(e);
    if (error.kind === "unreachable") return "unreachable";
    const none = error.kind === "http" && error.status === 404;
    return none ? "none" : "failed";
  }
}

/** Reads the setting each time the window opens. `setting` is the same object each time. */
export function useStoreChoice<T extends { store_choice: unknown }>(
  setting: Setting<T>,
) {
  const shown = useShown();
  const [held, setHeld] = useState<Held<T> | null>(null);
  const [lost, setLost] = useState<Lost | null>(null);
  // Counts the reads the user asked for.
  const [asks, setAsks] = useState(0);
  const [choosing, setChoosing] = useState(false);
  // The last change did not take hold; the words for it where it was not a choice.
  const [failed, setFailed] = useState<boolean | string>(false);
  // Counts what was asked of the service: an answer that comes after something newer was
  // asked, or after the window closed, says what no longer holds.
  const turn = useRef(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `asks` counts the retries
  useEffect(() => {
    if (!inApp || !shown) return;
    const mine = ++turn.current;
    setFailed(false);
    ask(setting).then((answer) => {
      if (mine !== turn.current) return;
      setHeld(typeof answer === "object" ? answer : null);
      setLost(answer === "unreachable" || answer === "failed" ? answer : null);
    });
    return () => {
      turn.current++;
    };
  }, [setting, shown, asks]);

  /** Reads again what may have changed while it was shown; null where that did not work, and
   *  what was shown then stays. `failure`: what the row says of that. */
  const refresh = async (failure?: string): Promise<T | null> => {
    const mine = ++turn.current;
    const answer = await ask(setting);
    if (mine !== turn.current) return null;
    if (typeof answer === "object") {
      setHeld(answer);
      return answer.now;
    }
    if (failure) setFailed(failure);
    return null;
  };

  /** Changes something of the store the setting was read from; what holds then, or null
   *  where the change did not take hold or that is not known. */
  const change = async (
    /** Sends it; resolves with the service's answer. */
    send: (store: string) => Promise<unknown>,
    /** Whether the change took hold, by what is read after no answer came to it. */
    took: (now: T) => boolean,
    failure: true | string = true,
  ): Promise<T | null> => {
    if (!held) return null;
    const { store } = held;
    let now: T | null = null;
    turn.current++;
    setChoosing(true);
    setFailed(false);
    try {
      now = setting.read(await send(store));
      setHeld(now && { now, store });
      setLost(now ? null : "failed");
    } catch {
      // The service may have made the change before it stopped answering, so what
      // holds now is read again; if that fails too, what was shown stays.
      const answer = await ask(setting);
      const read = typeof answer === "object" ? answer : null;
      if (read) setHeld(read);
      if (read?.store === store && took(read.now)) now = read.now;
      else setFailed(failure);
    }
    setChoosing(false);
    return now;
  };

  /** Sends a choice, null for none of the store's own. */
  const choose = (choice: T["store_choice"]) =>
    change(
      (store) =>
        invoke("store_choose", { store, route: setting.route, choice }),
      (now) => now.store_choice === choice,
    );

  return {
    shown,
    held,
    lost,
    choosing,
    failed,
    choose,
    change,
    refresh,
    /** Takes a failure's words away, as the user goes on. */
    forget: () => setFailed(false),
    retry: () => {
      setLost("asking");
      setAsks((n) => n + 1);
    },
  };
}

/** The row in place of a setting that could not be read. A service that is not used stops
 *  by itself, so that none answers is not a problem yet. */
export function LostRow(props: {
  name: string;
  /** What is said where a service answers and could not say. */
  failure: string;
  lost: Lost;
  /** The button's id. */
  id: string;
  onAgain: () => void;
}) {
  const { lost } = props;
  const line = {
    asking: ASKING,
    unreachable: NO_SERVICE,
    failed: props.failure,
  }[lost];
  return (
    <Row name={props.name} line={line} warn={lost === "failed"}>
      <HelpButton
        help={again(props.id, props.onAgain)}
        busy={lost === "asking"}
      />
    </Row>
  );
}

/** Takes the store's own choice back, in the menu of the row. */
export const reset = (id: string, waits: boolean, onPress: () => void) => ({
  label: W.settings.reset,
  id,
  disabled: waits,
  onPress,
});
