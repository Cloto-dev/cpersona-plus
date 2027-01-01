// Whose memories the memory screens show: this computer's, or those of a registered server.
// It is the user's choice for the memory screens and the search alone. Everything else, the
// settings and the processes among it, is of this computer and reads with `apiGet`.
import { useSyncExternalStore } from "react";
import { apiGet, type Target } from "./api";
import { readSince, turnsNow } from "./writing/turns";

const KEY = "cpp-source";
const LOCAL: Target = { kind: "local" };

/** The source that was kept as `text`; this computer for anything that names no server. */
export function readSource(text: string | null): Target {
  try {
    const kept = JSON.parse(text ?? "null");
    if (kept?.kind === "remote" && /^r_[0-9a-f]{8}$/.test(kept.id))
      return { kind: "remote", id: kept.id };
  } catch {
    // Not kept by this app.
  }
  return LOCAL;
}

function kept(): Target {
  try {
    return readSource(localStorage.getItem(KEY));
  } catch {
    return LOCAL;
  }
}

let source: Target | null = null;
const heard = new Set<() => void>();

const same = (a: Target, b: Target) => sourceKey(a) === sourceKey(b);

/** A text of its own for each source: what is kept of one is not of another, and screens are
 * made anew by it. */
export const sourceKey = (of: Target) => (of.kind === "remote" ? of.id : "");

export function sourceNow(): Target {
  source ??= kept();
  return source;
}

export function pickSource(to: Target) {
  if (same(to, sourceNow())) return;
  source = to;
  try {
    localStorage.setItem(KEY, JSON.stringify(to));
  } catch {
    // Past the quota: chosen until the app ends.
  }
  for (const hear of heard) hear();
}

export function useSource(): Target {
  return useSyncExternalStore((hear) => {
    heard.add(hear);
    return () => {
      heard.delete(hear);
    };
  }, sourceNow);
}

/** Reads a route of the CPersona whose memories are shown. */
export const readShown: typeof apiGet = async <T>(
  route: string,
  query?: Record<string, string>,
  target?: Target,
) => {
  const at = turnsNow();
  return readSince(await apiGet<T>(route, query, target ?? sourceNow()), at);
};
