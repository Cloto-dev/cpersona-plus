import type { MemoryTexts, Network } from "./data";

export interface GraphCap {
  /** Draw at most `n` memories at once. */
  cap: boolean;
  /** Within the cap, the most recalled memories first (ties to the newer). */
  prio: boolean;
  n: number;
}

export interface MountedGraph {
  destroy(): void;
}

export function mountGraph(
  pane: HTMLElement,
  network: Network,
  memory: MemoryTexts,
  opts?: {
    /** Where the layout is kept between visits, one key per store. */
    layoutKey?: string;
    /** The agent card's link to the agent's profile. */
    onProfile?: (agent: string) => void;
    cap?: GraphCap;
  },
): MountedGraph;
