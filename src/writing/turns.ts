// The locks that were turned here, against what was read of the memories. A list, a search
// and a memory's page each hold what they read, and one can have been read before a lock was
// turned and be shown after it, so the later of the two is what a memory is shown by.

/** A lock that was turned, and when: the count of those turned until then. */
export interface Turn {
  locked: boolean;
  at: number;
}

let count = 0;
const turns = new Map<string, Turn>();
/** How many were turned when the reading of a memory began. */
const readAt = new WeakMap<object, number>();
const heard = new Set<() => void>();

const keyOf = (store: string, id: number) => `${id} ${store}`;

export const turnsNow = () => count;

/** Notes of an answer of the service, and of its rows, that they were asked for `at` that
 * count. */
export function readSince<T>(answer: T, at: number): T {
  const { rows } = (answer ?? {}) as { rows?: unknown };
  for (const of of [answer, ...(Array.isArray(rows) ? rows : [])])
    if (of && typeof of === "object") readAt.set(of, at);
  return answer;
}

export function turned(store: string, id: number, locked: boolean) {
  turns.set(keyOf(store, id), { locked, at: ++count });
  for (const hear of heard) hear();
}

/** The last turn of the memory's lock, however long ago. */
export const lastTurn = (store: string, id: number): Turn | undefined =>
  turns.get(keyOf(store, id));

/** The last turn of the memory's lock, where that is later than what `of` tells. */
export function turnOf(store: string, of: { id: number }): Turn | undefined {
  const turn = lastTurn(store, of.id);
  return turn && turn.at > (readAt.get(of) ?? 0) ? turn : undefined;
}

export function hearTurns(hear: () => void) {
  heard.add(hear);
  return () => {
    heard.delete(hear);
  };
}
