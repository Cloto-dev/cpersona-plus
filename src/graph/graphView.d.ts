import type { OpenMemory } from "../memoryPage/useMemoryPages";
import type { MemoryTexts, Network } from "./data";

export interface GraphCap {
  /** Draw at most `n` memories at once; otherwise all that are given. */
  cap: boolean;
  /** Within the cap, the most recalled memories first (ties to the newer). */
  prio: boolean;
  n: number;
}

export interface MountedGraph {
  /** The drawn memories' texts and recall counts, once read. Until then no memory is
   * said to be recalled or not, and the newest are drawn first. That stays so with
   * null: they could not be read. */
  tell(texts: MemoryTexts | null): void;
  /** Light the memories `ids` (best first, at most 30 of those drawn) as the
   * results for `query`, dim the rest and move the view to them; an empty query
   * clears the search. `notes` say what the ranking lacks. With `stay` neither the view
   * nor what is chosen changes. */
  search(
    ids: readonly number[],
    query: string,
    notes?: readonly string[],
    stay?: boolean,
  ): void;
  /** Choose the memory `id`, as a click on its point does. */
  pick(id: number): void;
  /** Choose the memory `id` and move the view to it, near enough to tell it from those it
   * is joined to. When the network does not have it, say so and choose nothing. */
  centre(id: number): void;
  destroy(): void;
}

export function mountGraph(
  pane: HTMLElement,
  network: Network,
  opts: {
    /** Where the layout is kept between visits, one key per store. */
    layoutKey?: string;
    /** The agent card's link to the agent's profile. */
    onProfile?: (agent: string) => void;
    /** The memory card's button that opens the memory. `from` finds that button again. */
    onOpen?: OpenMemory;
    /** The search label's button that clears the search. */
    onClear?: () => void;
    cap: GraphCap;
  },
): MountedGraph;
