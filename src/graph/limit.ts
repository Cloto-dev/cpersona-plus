// How many memories the graph view draws at once, as the settings screen sets it. Kept
// in the app's own web storage, by the prototype's name for it. The graph is drawn
// anew whenever its screen is opened, which is when a change takes hold.
import type { GraphCap } from "./graphView";

const KEY = "cpp-gcap";

/** The memories /api/v1/graph gives: the newest ones, up to this many. */
export const GIVEN = 5000;
export const FEWEST = 100;

const DEFAULT: GraphCap = { cap: true, prio: true, n: 1000 };

/** What was typed as a number the setting can have. */
export function countOf(typed: string | number): number {
  const n = Math.round(Number(typed));
  return Number.isFinite(n) ? Math.min(GIVEN, Math.max(FEWEST, n)) : FEWEST;
}

export function readLimit(): GraphCap {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!kept) return DEFAULT;
    return {
      cap: kept.cap !== false,
      prio: kept.prio !== false,
      n: typeof kept.n === "number" ? countOf(kept.n) : DEFAULT.n,
    };
  } catch {
    return DEFAULT;
  }
}

/** Whether it was kept: the storage can be full. */
export function keepLimit(limit: GraphCap): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(limit));
    return true;
  } catch {
    return false;
  }
}
