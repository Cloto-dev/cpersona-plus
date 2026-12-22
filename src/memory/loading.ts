// The store's overview as the memory screens wait for it.
import type { ApiError, Overview } from "../api";
import { latest } from "../search/search";

/** The store's overview, once asked for. */
export type Loaded =
  | { state: "loading" }
  | { state: "ready"; data: Overview }
  | { state: "failed"; error: ApiError };

/** Asks for the overview, and tells what is known of it. Only the last request counts:
 * a busy service can take a minute to answer, and by then the window may be closed, or
 * closed and opened again. */
export function overviewLoader(
  ask: () => Promise<Loaded>,
  tell: (loaded: Loaded) => void,
) {
  const tickets = latest();
  return {
    load: () => {
      const ticket = tickets.next();
      tell({ state: "loading" });
      ask().then((answer) => {
        if (tickets.isLatest(ticket)) tell(answer);
      });
    },
    /** Forgets what was read, and drops an answer that is still to come. */
    drop: () => {
      tickets.next();
      tell({ state: "loading" });
    },
  };
}
