// Where the search's results come from. A search ranks the store as CPersona's recall
// ranks it for an AI (the same order), read through the store's service, and a search
// made in the app is not counted as a recall. The screens take the ranking as a
// Ranker, so they do not depend on how it is read.
import type { ApiError, EpisodeRow, MemoryRow } from "../api";

/** What the service answers a search with. */
export interface Ranking<T> {
  /** Best first. */
  rows: T[];
  /** Whether the query was ranked with the embedding model: "used", another word
   * where all or some of the agents' records were ranked without it, or null when
   * nothing was ranked. */
  vector?: string | null;
  /** The agents searched, of those that hold records: fewer when time ran out. */
  agents?: { searched: number; readable: number };
}

export interface Ranker {
  /** Whether the running service ranks a search as a recall does; null when it
   * cannot be told now. */
  ranks(): Promise<boolean | null>;
  /** The memories that answer `query`, best first. */
  memories(query: string): Promise<Ranking<MemoryRow>>;
  /** The episodes that answer `query`, best first. */
  episodes(query: string): Promise<Ranking<EpisodeRow>>;
}

/** A ranking as a screen shows it: the rows for `query`, or why there are none. */
export type Ranked<T> =
  ({ query: string } & Ranking<T>) | { query: string; error: ApiError };
