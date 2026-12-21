// The graph view's data: the store's network as /api/v1/graph draws it, and, for each
// memory drawn, the start of its text and how many times it was recalled. The picture
// carries no text, so the labels, the readout and the 1,000 cap read them from the
// memory list, which pages newest first, in the order the network picks its memories.
import type { MemoryPage } from "../api";

export interface GraphNode {
  id: string;
  kind: "agent" | "memory" | "entity";
  agent?: string;
  label?: string;
  mem?: number;
  timestamp?: string;
  entity?: number;
}

export interface GraphLink {
  s: string;
  t: string;
  kind: "structure" | "similar" | "declared";
  w?: number;
  label?: string;
}

/** What /api/v1/graph answers for the whole store. */
export interface Network {
  view: string;
  /** Memories in the store. */
  total: number;
  /** Memories drawn: the newest, up to the server's limit. */
  shown: number;
  nodes: GraphNode[];
  links: GraphLink[];
}

export type MemoryTexts = Record<
  number,
  { content: string; recall_count: number }
>;

/** The memory ids a network draws. */
export function drawnMemories(network: Network): Set<number> {
  const ids = new Set<number>();
  for (const n of network.nodes)
    if (n.kind === "memory" && n.mem != null) ids.add(n.mem);
  return ids;
}

/** Read pages of the memory list until every memory in `ids` has its text, or the
 * list ends. A memory stored between two pages pushes the rest down by one, so a
 * page can repeat the last row of the one before; that row is kept once. */
export async function readTexts(
  ids: Set<number>,
  page: (offset: number, limit: number) => Promise<MemoryPage>,
  limit = 200,
): Promise<MemoryTexts> {
  const texts: MemoryTexts = {};
  let found = 0;
  let offset = 0;
  while (found < ids.size) {
    const { total, rows } = await page(offset, limit);
    for (const r of rows)
      if (ids.has(r.id) && !(r.id in texts)) {
        texts[r.id] = { content: r.snippet, recall_count: r.recall_count };
        found++;
      }
    offset += rows.length;
    if (rows.length < limit || offset >= total) break;
  }
  return texts;
}
