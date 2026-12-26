// What the screen for the store's state knows, kept beside the screen so that it outlives a
// visit. The check reads the whole store and takes seconds on a large one, so its answer
// stands, with its time, until the user asks for another or the window closes; one that runs
// goes on when the screen is left. The facts are quick, and are read at each visit.
import { type ApiError, type apiGet, asApiError, type Target } from "../api";
import { readerOf, useOfSource } from "../memory/ofSource";
import { latest } from "../search/search";
import type { HealthAnswer, State } from "./data";

export type Health =
  | { state: "checking" }
  | { state: "ready"; answer: HealthAnswer; at: Date }
  /** Another check runs, and the service makes one at a time. */
  | { state: "busy" }
  /** This viewer may not see it. */
  | { state: "hidden" }
  | { state: "failed"; error: ApiError };

export type Facts =
  /** `was`: what the last visit showed, which stands until the answer comes. */
  | { state: "asking"; was: State | null }
  | { state: "ready"; now: State }
  | { state: "failed"; error: ApiError };

export interface Known {
  health: Health;
  facts: Facts;
}

const UNASKED: Known = {
  health: { state: "checking" },
  facts: { state: "asking", was: null },
};

/** The service answered, and not with what was asked for: not the same as no answer. */
const OTHER_ANSWER: ApiError = {
  kind: "http",
  status: 200,
  message: "not the answer to this question",
};

function failedHealth(e: unknown): Health {
  const error = asApiError(e);
  if (error.kind === "http" && error.status === 429) return { state: "busy" };
  if (error.kind === "http" && error.status === 404) return { state: "hidden" };
  return { state: "failed", error };
}

export function healthBoard(
  get: typeof apiGet,
  tell: (known: Known) => void,
  now = () => new Date(),
) {
  const checks = latest();
  const reads = latest();
  let known = UNASKED;
  let asked = false;
  const set = (part: Partial<Known>) => {
    known = { ...known, ...part };
    tell(known);
  };

  /** Has the store checked anew. */
  const check = () => {
    if (asked && known.health.state === "checking") return;
    asked = true;
    const ticket = checks.next();
    set({ health: { state: "checking" } });
    get<HealthAnswer>("health")
      .then((answer): Health => {
        // An answer without its list is not one that found nothing.
        if (!Array.isArray(answer?.issues)) throw OTHER_ANSWER;
        return { state: "ready", answer, at: now() };
      })
      .catch(failedHealth)
      .then((health) => checks.isLatest(ticket) && set({ health }));
  };

  /** Reads the facts. */
  const read = () => {
    const ticket = reads.next();
    const { facts } = known;
    const was = facts.state === "ready" ? facts.now : null;
    set({ facts: { state: "asking", was } });
    get<State>("state")
      .then((now): Facts => {
        if (!now || typeof now !== "object") throw OTHER_ANSWER;
        return { state: "ready", now };
      })
      .catch((e): Facts => ({ state: "failed", error: asApiError(e) }))
      .then((facts) => reads.isLatest(ticket) && set({ facts }));
  };

  return {
    check,
    read,
    /** The screen opened. */
    open() {
      read();
      if (known.health.state !== "ready") check();
    },
    /** Forgets what was read, and drops an answer that is still to come: the window closed,
     *  or the store may be another one. */
    drop() {
      checks.next();
      reads.next();
      asked = false;
      set(UNASKED);
    },
  };
}

export type HealthBoard = ReturnType<typeof healthBoard>;

export function useHealth(source: Target): {
  known: Known;
  board: HealthBoard;
} {
  const { made, known } = useOfSource<HealthBoard, Known>(
    source,
    UNASKED,
    (of, tell) => healthBoard(readerOf(of), tell),
  );
  return { known, board: made };
}
