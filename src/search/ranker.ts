import type { Ranker } from "./rank";

/** The app's ranker. The store's service has no route yet that ranks as a recall
 * does, and the search's labels say recall, so the app shows no other ranking in its
 * place: until there is one, the rail's search button and Cmd/Ctrl+K do nothing. */
export const ranker: Ranker | null = null;
