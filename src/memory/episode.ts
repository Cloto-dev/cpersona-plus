import type { EpisodeRow } from "../api";

/** When the conversation took place, else when it was stored: the time the store
 * orders episodes by, and the one the list shows. */
export function episodeTime(
  e: Pick<EpisodeRow, "start_time" | "end_time" | "created_at">,
): string {
  return e.end_time || e.start_time || e.created_at;
}
