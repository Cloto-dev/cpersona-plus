// What the page reads: the record it shows, and of a memory the ones most like it, which
// the service finds by the stored vectors and joins to it as the graph's lines.
import { type apiGet, asApiError, type Episode, type Memory } from "../api";
import { dateTimeStored, fmt } from "../format";
import type { GraphLink } from "../graph/data";
import { episodeTime } from "../memory/episode";
import { W } from "../words";

const WORDS = W.memory.page;

/** What a page can show, by the name of its route. */
export type Kind = "memory" | "episode";

/** A memory or an episode as the page shows it. */
export interface Shown {
  agent: string;
  /** The time above the text, and what time it is. */
  time: { is: string; at: string };
  text: string;
  /** What is known besides; those without a value are not shown. `long`: the value can be
   * longer than the others and gets a line of its own. */
  facts: { name: string; value: string | null; long?: boolean }[];
  /** The memory whose lock is one of the facts, as it was read; an episode has none. */
  lock: Memory | null;
  number: string;
  /** Whether it is a point on the graph, with lines to the ones like it. */
  onGraph: boolean;
}

const known = (stored: string | null) => stored && dateTimeStored(stored);

export const lockSays = (locked: boolean) =>
  locked ? WORDS.locked : WORDS.unlocked;

function ofMemory(m: Memory): Shown {
  return {
    agent: m.agent_id,
    time: { is: WORDS.stored, at: dateTimeStored(m.timestamp) },
    text: m.content,
    facts: [
      { name: WORDS.recalls, value: fmt(m.recall_count) },
      { name: WORDS.lastRecalled, value: known(m.last_recalled_at) },
      { name: WORDS.lock, value: lockSays(m.locked) },
      { name: WORDS.project, value: m.project_id },
      { name: WORDS.channel, value: m.channel },
    ],
    lock: m,
    number: `mem:${m.id}`,
    onGraph: true,
  };
}

function ofEpisode(e: Episode): Shown {
  const at = episodeTime(e);
  return {
    agent: e.agent_id,
    time: {
      is:
        at === e.end_time
          ? WORDS.ended
          : at === e.start_time
            ? WORDS.started
            : WORDS.stored,
      at: dateTimeStored(at),
    },
    text: e.summary,
    facts: [
      { name: WORDS.started, value: known(e.start_time) },
      { name: WORDS.ended, value: known(e.end_time) },
      { name: WORDS.keywords, value: e.keywords, long: true },
      { name: WORDS.project, value: e.project_id },
      { name: WORDS.channel, value: e.channel },
    ],
    lock: null,
    number: `ep:${e.id}`,
    onGraph: false,
  };
}

export async function readShown(
  get: typeof apiGet,
  kind: Kind,
  id: number,
): Promise<Shown> {
  const query = { id: String(id) };
  return kind === "memory"
    ? ofMemory(await get<Memory>(kind, query))
    : ofEpisode(await get<Episode>(kind, query));
}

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
