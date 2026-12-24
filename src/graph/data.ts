// The graph view's data: the store's network as /api/v1/graph draws it, and then, for each
// memory drawn, the start of its text and how many times it was recalled. The picture
// carries no text, so the labels, the readout and the 1,000 cap read them from the
// memory list, which pages newest first, in the order the network picks its memories.
import type { apiGet, MemoryPage } from "../api";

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

/** Read the store's network, and then its memories' texts, telling each as it comes.
 * Returns a way to stop: nothing more is asked for or told after it. */
export function readGraph(
  get: typeof apiGet,
  tell: {
    begins: () => void;
    network: (network: Network) => void;
    /** null: they could not be read. */
    texts: (texts: MemoryTexts | null) => void;
    /** The network could not be read. */
    failed: (error: unknown) => void;
  },
): () => void {
  let on = true;
  const read = async () => {
    const network = await get<Network>("graph");
    if (!on) return;
    tell.network(network);
    const texts = await readTexts(drawnMemories(network), (offset, limit) =>
      on
        ? get<MemoryPage>("memories", {
            offset: String(offset),
            limit: String(limit),
          })
        : Promise.reject("stopped"),
    ).catch(() => null);
    if (on) tell.texts(texts);
  };
  tell.begins();
  read().catch((error) => on && tell.failed(error));
  return () => {
    on = false;
  };
}
