// Where the search's results come from. A search ranks the store as CPersona's recall
// ranks it for an AI (the same order), read through the store's service, and a search
// made in the app is not counted as a recall. The screens take the ranking as a
// Ranker, so they do not depend on how it is read.
import type { ApiError, EpisodeRow, MemoryRow } from "../api";

export interface Ranker {
  /** The memories that answer `query`, best first. */
  memories(query: string): Promise<MemoryRow[]>;
  /** The episodes that answer `query`, best first. */
  episodes(query: string): Promise<EpisodeRow[]>;
}

/** A ranking as a screen shows it: the rows for `query`, or why there are none. */
export type Ranked<T> =
  { query: string; rows: T[] } | { query: string; error: ApiError };
