// The row for the embeddings of the server whose memories are looked at, made of what its
// /api/v1/state says. Of a store here the app's process reads the same answer
// (src-tauri/src/vectors.rs), and the rules are its.
import { VIEWING } from "../remotes/viewingWords";
import { type Said, type VectorsRow, vectorsRow } from "./vectors";

const FILLS = ["disabled", "running", "queued", "paused_backend", "idle"];
type Counts = Extract<Said, { kind: "counts" }>;

type Json = Record<string, unknown>;
const fields = (value: unknown): Json =>
  value && typeof value === "object" ? (value as Json) : {};

/** What is said there of its embeddings. */
export function saidBy(state: unknown): Said {
  const { vectors } = fields(state);
  if (vectors === undefined) return { kind: "silent" };
  const { mode, state: is, repair_busy: repairing, backfill } = fields(vectors);
  const { state: fill, ...counted } = fields(backfill);
  const { done, total, remaining, failed } = counted;
  const counts = { done, total, remaining, failed };
  if (
    typeof mode !== "string" ||
    typeof repairing !== "boolean" ||
    !FILLS.includes(fill as string) ||
    Object.values(counts).some((n) => typeof n !== "number")
  )
    return { kind: "unreadable" };
  if (is === "held") return { kind: "held" };
  // The model was installed a moment ago, and no record is counted yet.
  if (mode === "none" && is === "starting") return { kind: "later" };
  if (is === "not_set_up") return { kind: "not_set_up" };
  if (mode === "none" || is === "off") return { kind: "off" };
  return {
    ...(counts as Pick<Counts, keyof typeof counts>),
    kind: "counts",
    repairing,
    fill: fill as Counts["fill"],
    // Of one that was not asked yet, only that the fill waits for it tells.
    server_ok:
      is === "in_use" ||
      is === "starting" ||
      is === "idle" ||
      (is === "unknown" && fill !== "paused_backend"),
  };
}

/** The row, which has nothing to press: who runs the server sees to its embeddings. Null
 * where its CPersona does not tell of them. */
export function serverVectors(state: unknown): VectorsRow | null {
  const said = saidBy(state);
  const { model } = fields(fields(state).vectors);
  const row = vectorsRow({
    said,
    known: said.kind !== "silent",
    model: typeof model === "string" ? model : null,
    press: null,
  });
  if (!row) return null;
  const told = { ...row, main: null };
  switch (said.kind) {
    // The model or the embedding server: which of them it lacks is not told.
    case "not_set_up":
      return { ...told, line: VIEWING.noEmbeddings };
    case "later":
      return {
        ...told,
        mark: "starting",
        line: VIEWING.startingEmbeddings,
        warn: false,
      };
    default:
      return told;
  }
}
