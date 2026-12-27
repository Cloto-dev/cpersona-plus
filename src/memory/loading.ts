// The store's overview as the memory screens wait for it.
import type { ApiError, Overview } from "../api";
import { latest } from "../search/search";

/** The store's overview, once asked for. */
export type Loaded =
  | { state: "loading" }
  | { state: "ready"; data: Overview }
  | { state: "failed"; error: ApiError };

/** Whether the memories are no longer the user's to see here, as after signing out of their
 * server: what was read is then not left on the screen. */
const barred = ({ kind }: ApiError) =>
  kind !== "unreachable" && kind !== "http";

/** Asks for the overview, and tells what is known of it. Only the last request counts:
 * a busy service can take a minute to answer, and by then the window may be closed, or
 * closed and opened again. */
export function overviewLoader(
  ask: () => Promise<Loaded>,
  tell: (loaded: Loaded) => void,
) {
  const tickets = latest();
  let known: Loaded = { state: "loading" };
  let asking = false;
  /** The store was changed while it was asked for. */
  let stale = false;
  const learn = (loaded: Loaded) => {
    known = loaded;
    tell(loaded);
  };
  const request = (take: (answer: Loaded) => void) => {
    const ticket = tickets.next();
    asking = true;
    stale = false;
    ask().then((answer) => {
      if (!tickets.isLatest(ticket)) return;
      asking = false;
      take(answer);
      if (stale) again();
    });
  };
  const again = () => {
    if (asking) return;
    request((answer) => {
      const lost =
        known.state === "ready" &&
        answer.state === "failed" &&
        !barred(answer.error);
      const same = JSON.stringify(answer) === JSON.stringify(known);
      if (!lost && !same) learn(answer);
    });
  };
  return {
    load: () => {
      learn({ state: "loading" });
      request(learn);
    },
    /** Asks again for someone who comes back to the screens, which show what was read until
     * there is something else to show: memories come in while the user is in an AI app. */
    again,
    /** Asks again since the store was changed here: an answer that is on its way can be from
     * before that. */
    changed: () => {
      if (asking) stale = true;
      else again();
    },
    /** Forgets what was read, and drops an answer that is still to come. */
    drop: () => {
      tickets.next();
      asking = false;
      learn({ state: "loading" });
    },
  };
}
