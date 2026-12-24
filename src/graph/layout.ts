// Where the graph view's points are, kept between visits, one entry per store. The
// forces lay a graph out once; from then on a point is where it was left, and only the
// user moves it. Points that come later find their places among the others, which stay.

export type Place = [x: number, y: number];

export interface Layout {
  pos: Record<string, Place>;
  /** How much of the laying out was still to come when it was kept: 0 once done. */
  heat: number;
}

/** Below this the laying out is over. */
export const COLD = 0.004;
/** The strength at which new points find their places. */
const ADDED = 0.3;

export function readLayout(key: string): Layout {
  try {
    const kept = JSON.parse(localStorage.getItem(key) ?? "null");
    if (kept?.pos) return { pos: kept.pos, heat: Number(kept.heat) || 0 };
  } catch {
    // Kept by nothing that can be read: laid out anew.
  }
  return { pos: {}, heat: 1 };
}

export function keepLayout(
  key: string,
  nodes: readonly { id: string; x: number; y: number }[],
  heat: number,
) {
  const tenth = (v: number) => Math.round(v * 10) / 10;
  const pos = Object.fromEntries(
    nodes.map((n) => [n.id, [tenth(n.x), tenth(n.y)]]),
  );
  try {
    localStorage.setItem(key, JSON.stringify({ t: Date.now(), heat, pos }));
  } catch {
    // Past the quota: not remembered.
  }
}

/** How the forces start on `of` points, `known` of which have their places in `kept`:
 * at which strength, and whether the known ones are held where they are. */
export function startOf(kept: Layout, known: number, of: number) {
  if (known === 0) return { heat: 1, hold: false };
  // Left before it was done: it goes on from there.
  if (kept.heat > COLD) return { heat: kept.heat, hold: false };
  return known === of ? { heat: 0, hold: false } : { heat: ADDED, hold: true };
}
