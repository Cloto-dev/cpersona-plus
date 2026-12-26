// The app's ranker: GET /api/v1/search?sort=relevance, which answers what an AI's
// recall would, in its order. The search's labels say recall, so a service that does
// not know this sort is shown as one without a search, never with another order.
import {
  asApiError,
  type EpisodeRow,
  type MemoryRow,
  type Target,
} from "../api";
import { readerOf } from "../memory/ofSource";
import type { Ranker, Ranking } from "./rank";

type Get = <T>(route: string, query?: Record<string, string>) => Promise<T>;

/** How many rows a search asks for, on every screen, so that all of them show one
 * ranking: how many are asked for also sets how far a recall looks. It is a page of
 * the lists, and leaves the graph view more than the 30 it lights, as it may not draw
 * every memory ranked. */
export const LIMIT = 50;

/** What a service says of itself, as far as telling two of them apart takes. */
interface Instance {
  key?: string;
  version?: string;
  pid?: number;
}

/** `named`: the service says which one it is, so what was learned of it is kept for as long
 * as it runs. */
export function serviceRanker(get: Get, named = true): Ranker {
  // What was learned, and of which service. One that is asked twice at once is asked once.
  let known: { service: string; ranks: boolean } | null = null;
  let asking: Promise<boolean | null> | null = null;

  const search = <T>(kind: string, q: string) =>
    get<Ranking<T>>("search", {
      sort: "relevance",
      kind,
      q,
      limit: String(LIMIT),
    });

  /** The running service, or null for a server that does not say which one it is. */
  async function service(): Promise<string | null> {
    if (!named) return null;
    try {
      const { key, version, pid } = await get<Instance>("instance");
      return JSON.stringify([key, version, pid]);
    } catch (e) {
      if (asApiError(e).kind === "http") return null;
      throw e;
    }
  }

  async function learn(): Promise<boolean | null> {
    try {
      const running = await service();
      if (running !== null && known?.service === running) return known.ranks;
      // An empty query runs no recall: a service that knows the sort answers no rows,
      // and one that does not refuses it (400), or has no search at all (404).
      const ranks = await search("memories", "").then(
        () => true,
        (e) => {
          const error = asApiError(e);
          if (error.kind === "http" && [400, 404].includes(error.status))
            return false;
          throw e;
        },
      );
      known = running === null ? null : { service: running, ranks };
      return ranks;
    } catch {
      return null;
    }
  }

  return {
    ranks: () => {
      asking ??= learn().finally(() => {
        asking = null;
      });
      return asking;
    },
    memories: (query) => search<MemoryRow>("memories", query),
    episodes: (query) => search<EpisodeRow>("episodes", query),
  };
}

/** The ranker of `of`. Which service runs is told only on this computer. */
export const rankerOf = (of: Target): Ranker =>
  serviceRanker(readerOf(of), of.kind === "local");
