// What the page of a memory reads besides the memory: the memories most like it, which the
// service finds by the stored vectors and joins to it as the graph's lines.
import { type apiGet, asApiError, type Memory } from "../api";
import type { GraphLink } from "../graph/data";

/** How many are shown. The service joins a memory to no more. */
const MOST = 3;

export interface Similar {
  /** Whether the memory has a vector to compare. */
  hasVector: boolean;
  /** The nearest first. */
  rows: Memory[];
}

/** The ids of the memories that a line of likeness joins to `id`, the nearest first. */
export function nearest(links: GraphLink[], id: number): number[] {
  const me = `m:${id}`;
  return links
    .filter((l) => l.kind === "similar" && (l.s === me || l.t === me))
    .sort((a, b) => (b.w ?? 0) - (a.w ?? 0))
    .slice(0, MOST)
    .map((l) => Number((l.s === me ? l.t : l.s).slice("m:".length)));
}

export const isGone = (e: unknown) => {
  const error = asApiError(e);
  return error.kind === "http" && error.status === 404;
};

export async function readSimilar(
  get: typeof apiGet,
  id: number,
): Promise<Similar> {
  const { links, has_vector } = await get<{
    links: GraphLink[];
    has_vector: boolean;
  }>("graph", { around: String(id), hops: "1" });
  const found = await Promise.all(
    nearest(links, id).map((near) =>
      get<Memory>("memory", { id: String(near) }).catch((e) => {
        // Deleted since the lines were drawn.
        if (isGone(e)) return null;
        throw e;
      }),
    ),
  );
  return { hasVector: has_vector, rows: found.filter((m) => m !== null) };
}
