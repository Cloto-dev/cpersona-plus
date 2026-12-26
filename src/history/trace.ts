// One recall read from the trace the service kept of it: how many records were left after
// each stage, and why a candidate was not returned. A trace is shown as it was recorded; a
// part it does not have is left out.

import { W } from "../words";
import type { RecordText } from "./data";

type Named = string | { ref: string };

interface Decision {
  ref: string;
  signal: string | null;
  score: number | null;
  /** Only where it differs from the signal's own in `thresholds`. */
  threshold?: number | null;
  passed: boolean;
  reason?: string | null;
}

export interface Trace {
  fusion?: { ref: string }[];
  gate?: {
    decisions?: Decision[];
    thresholds?: Record<string, number>;
  };
  /** `kept` only where the stage ran. */
  autocut?: { kept?: number; dropped?: Named[] };
  order?: { cut_by_count?: Named[] };
  /** Records added beside those the gate let through. */
  reservation?: Named[];
  /** A reconstruct's trace: the recall it was made from, and how it bundled the records. */
  recall?: Trace;
  clusters?: string[][];
}

/** What /api/v1/recall answers. */
export interface RecallDetail {
  id: number;
  at: string;
  tool: string;
  agent_id: string;
  deep: boolean;
  query: string;
  /** The records returned, in the order of the answer: a recall's ends with the best one,
   * a reconstruct's begins with it. Null for the agent's profile, which has no number. */
  returned: (string | null)[];
  ms: number;
  trace: Trace | null;
  records: Record<string, RecordText>;
}

export interface Stage {
  id: keyof typeof W.history.stages;
  n: number;
  /** How many more (or fewer) than after the stage before; null for the first. */
  change: number | null;
}

/** A record of the recall's, and what is said of it. */
export interface Judged {
  ref: string;
  note: string;
}

export interface Told {
  stages: Stage[];
  returned: Judged[];
  left: Judged[];
}

const PROFILE = "profile";
const refOf = (x: Named) => (typeof x === "string" ? x : x.ref);

/** A score as people read it. The trace keeps four digits, and the small ones of a rank
 * fusion differ only in the third. */
export const scoreText = (x: number) =>
  x !== 0 && Math.abs(x) < 0.1 ? String(+x.toPrecision(3)) : x.toFixed(3);

/** Two scores that differ, written so that they are seen to. */
function apart(a: number, b: number): [string, string] {
  const short: [string, string] = [scoreText(a), scoreText(b)];
  return short[0] === short[1] ? [String(a), String(b)] : short;
}

function gateReason(d: Decision, thresholds: Record<string, number>): string {
  const R = W.history.reasons;
  if (d.reason === "profile_small_pool") return R.smallProfile;
  if (d.reason === "unscored_volume") return R.unscored;
  const threshold =
    d.threshold ?? (d.signal === null ? null : thresholds[d.signal]);
  return typeof d.score === "number" && typeof threshold === "number"
    ? R.score(...apart(d.score, threshold))
    : R.gate;
}

export function readTrace(e: RecallDetail): Told {
  const whole = e.trace ?? {};
  const assembled = e.tool === "reconstruct";
  const tr = whole.recall ?? whole;
  // A reconstruct's items are made of records alone, whatever became of the profile.
  const counts = (ref: string) => !(assembled && ref === PROFILE);
  const refs = (list: Named[] = []) => list.map(refOf).filter(counts);

  const thresholds = tr.gate?.thresholds ?? {};
  const decisions = tr.gate?.decisions?.filter((d) => counts(d.ref));
  const decided = new Map(decisions?.map((d) => [d.ref, d]));
  const candidates = decisions ? [...decided.keys()] : refs(tr.fusion);
  const dropped = new Set(refs(tr.autocut?.dropped));
  const cut = new Set(refs(tr.order?.cut_by_count));
  const reserved = new Set(refs(tr.reservation));
  const returned = e.returned.map((r) => r ?? PROFILE);
  // The best one first, as a long list shows only its start.
  if (!assembled) returned.reverse();
  const back = new Set(returned);

  const amounts: [Stage["id"], number][] = [];
  if (decisions || tr.fusion) amounts.push(["candidates", candidates.length]);
  const passed = decisions?.filter((d) => d.passed).length;
  if (passed !== undefined) amounts.push(["passed", passed]);
  if (typeof tr.autocut?.kept === "number")
    amounts.push([
      "kept",
      passed === undefined ? tr.autocut.kept : passed - dropped.size,
    ]);
  amounts.push(["returned", returned.length]);

  const bundled = (ref: string) =>
    whole.clusters?.some((c) => c.includes(ref) && c.some((r) => back.has(r)));
  const why = (ref: string): string => {
    const d = decided.get(ref);
    if (d && !d.passed) return gateReason(d, thresholds);
    if (dropped.has(ref)) return W.history.reasons.drop;
    if (cut.has(ref)) return W.history.reasons.count;
    if (bundled(ref)) return W.history.reasons.bundled;
    return assembled ? W.history.reasons.count : "";
  };
  const said = (ref: string): string => {
    const d = decided.get(ref);
    const score = typeof d?.score === "number" ? scoreText(d.score) : null;
    return W.history.noted(
      [
        score && W.history.score(score),
        reserved.has(ref)
          ? W.history.reserved
          : d && !d.passed && W.history.belowGate,
      ].filter((s) => typeof s === "string"),
    );
  };

  return {
    stages: amounts.map(([id, n], i) => ({
      id,
      n,
      change: i ? n - amounts[i - 1][1] : null,
    })),
    returned: returned.map((ref) => ({ ref, note: said(ref) })),
    left: candidates
      .filter((ref) => !back.has(ref))
      .map((ref) => ({ ref, note: why(ref) })),
  };
}
