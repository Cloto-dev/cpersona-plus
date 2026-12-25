// Whether a store keeps its recalls in the history, as `/api/v1/recalls` answers it beside
// the rows.

export interface Recording {
  recalls: boolean;
  /** What decided it, first asked first. */
  decided_by: "server" | "store_choice" | "default";
  /** The store's own choice, whether or not it is what decided. */
  store_choice: boolean | null;
  /** How many of the newest recalls are kept. */
  recalls_kept: number;
  /** How many there are now; not told by a service that cannot delete them, nor to who may
   *  not read every agent's. */
  recalls_held?: number;
}

const DECIDERS = ["server", "store_choice", "default"];

/** Reads it from an answer; null when the service is of a version whose recording cannot be
 *  chosen, or it answers what this app does not know. */
export function readRecording(answer: unknown): Recording | null {
  const r = (answer as { recording?: Partial<Recording> } | null)?.recording;
  if (typeof r !== "object" || r === null) return null;
  const known =
    typeof r.recalls === "boolean" &&
    DECIDERS.includes(r.decided_by as string) &&
    (r.store_choice === null || typeof r.store_choice === "boolean") &&
    typeof r.recalls_kept === "number" &&
    (r.recalls_held === undefined || typeof r.recalls_held === "number");
  return known ? (r as Recording) : null;
}
