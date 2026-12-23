// What the search asks the ranker for, and what it holds of the answers, apart from
// the screens. It holds one answer for each kind of result, a failure included, and
// asks only for what it does not hold: moving between the screens, or typing a query
// back to the one applied, sends nothing.
import { asApiError } from "../api";
import type { Ranker } from "./rank";
import { type Answer, type Kind, latest } from "./search";

export type Held = Record<Kind, Answer | null>;
export const NOTHING: Held = { memories: null, episodes: null };

export interface Asker {
  /** The screens need the ranking of `kind` for `query`. It is asked for unless it is
   * held or on its way; one that failed is asked for again. An empty query drops
   * everything and asks nothing. */
  want(query: string, kind: Kind): void;
}

export function asker(
  ranker: Ranker,
  /** What is held now. While an answer is on its way, the one for the query before
   * it stays. */
  tell: (held: Held) => void,
  /** The service that runs now does not rank searches. */
  lost: () => void,
): Asker {
  const tickets = latest();
  let held = NOTHING;
  let asked: { query: string; kind: Kind } | null = null;
  const hold = (next: Held) => {
    held = next;
    tell(held);
  };
  const forget = () => {
    // A search sent cannot be taken back; its answer is dropped when it comes.
    tickets.next();
    asked = null;
  };

  /** The answer to show, or null when the service does not rank searches. */
  async function answer(
    query: string,
    kind: Kind,
    wanted: () => boolean,
  ): Promise<Answer | null> {
    for (let again = true; ; again = false) {
      try {
        return kind === "episodes"
          ? { kind, ranked: { query, ...(await ranker.episodes(query)) } }
          : { kind, ranked: { query, ...(await ranker.memories(query)) } };
      } catch (e) {
        const error = asApiError(e);
        const status = error.kind === "http" ? error.status : 0;
        // The service keeps only the newest search it was sent. One still wanted here
        // lost its place to another window's, or to an older one that arrived later.
        if (status === 409 && again && wanted()) continue;
        // Refused: either the service that runs now does not know the sort, or it is
        // the query that it does not take.
        if (status === 400 && wanted() && (await ranker.ranks()) === false)
          return null;
        return { kind, ranked: { query, error } };
      }
    }
  }

  function ask(query: string, kind: Kind) {
    const ticket = tickets.next();
    const wanted = () => tickets.isLatest(ticket);
    asked = { query, kind };
    const keep = (k: Kind) => {
      const a = held[k];
      if (!a || "error" in a.ranked) return null;
      return k === kind || a.ranked.query === query ? a : null;
    };
    hold({ memories: keep("memories"), episodes: keep("episodes") } as Held);
    answer(query, kind, wanted).then((got) => {
      if (!wanted()) return;
      asked = null;
      if (got) hold({ ...held, [kind]: got });
      else lost();
    });
  }

  return {
    want(query, kind) {
      if (!query) {
        forget();
        hold(NOTHING);
        return;
      }
      if (asked && asked.query !== query) forget();
      if (asked?.kind === kind) return;
      const ranked = held[kind]?.ranked;
      if (ranked?.query === query && !("error" in ranked)) return;
      ask(query, kind);
    },
  };
}
