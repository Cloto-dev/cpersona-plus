// What the service answers about the history (/api/v1/recalls and /api/v1/recall), and how
// the screen asks for it.
import { W } from "../words";

/** The start of a record as it is now; `missing` when it is gone, or not this viewer's. */
export interface RecordText {
  text: string | null;
  missing: boolean;
}

interface Base {
  id: number;
  at: string;
  tool: string;
  agent_id: string;
  project_id: string;
  channel: string;
}

export interface RecallRow extends Base {
  kind: "recall";
  deep: boolean;
  query: string;
  /** How many records it returned. */
  returned: number;
  ms: number;
  /** Whether the record filtered by was returned, or only a candidate. */
  returned_ref?: boolean;
}

type Counts = Record<string, number>;

/** What else is kept of a write: a closed list, none of it a record's text. */
export interface WriteDetail {
  result?: string;
  lock?: boolean;
  associations?: Counts;
  filed?: unknown;
  truncated?: boolean;
  chars_before?: number;
  chars_after?: number;
  was_locked?: boolean;
  counts?: Counts;
  ops?: Counts;
  checks?: Counts;
  mode?: string;
  moved_out?: boolean;
  refs_dropped?: number | boolean;
}

export interface WriteRow extends Base {
  kind: "write";
  via: string;
  other_agent_id?: string;
  refs: string[];
  /** How many records it touched, which can be more than `refs` names. */
  n: number;
  detail: WriteDetail;
  /** The first of `refs`. */
  records: Record<string, RecordText>;
}

export type HistoryRow = RecallRow | WriteRow;

export interface HistoryPage {
  rows: HistoryRow[];
  next: string | null;
  recording: { recalls: boolean; writes: boolean };
  dropped: number;
}

/** The agent a write to every agent's records is kept under. */
export const EVERY_AGENT = "*";

/** How many rows one request asks for. */
export const PAGE = 50;

export const rowKey = (r: HistoryRow) => `${r.kind}-${r.id}`;

/** A dot before a kind's word: what the kind did to the store. */
export type Effect = "recall" | "add" | "change" | "remove";

export interface Kind {
  id: keyof typeof W.history.kinds;
  effect: Effect;
  tools: string[];
}

/** The kinds in the menu's order; those of a write follow the recall. */
export const KINDS: Kind[] = [
  { id: "recall", effect: "recall", tools: ["recall", "reconstruct"] },
  { id: "store", effect: "add", tools: ["store"] },
  { id: "update", effect: "change", tools: ["update_memory"] },
  {
    id: "delete",
    effect: "remove",
    tools: ["delete_memory", "delete_episode", "delete_agent_data"],
  },
  { id: "episode", effect: "add", tools: ["archive_episode"] },
  { id: "profile", effect: "change", tools: ["update_profile"] },
  { id: "lock", effect: "change", tools: ["lock_memory", "unlock_memory"] },
  { id: "declare", effect: "change", tools: ["declare_associations"] },
  { id: "folders", effect: "change", tools: ["organize_folders"] },
  { id: "merge", effect: "add", tools: ["merge_memories"] },
  { id: "import", effect: "add", tools: ["import_memories"] },
  { id: "export", effect: "change", tools: ["export_memories"] },
  { id: "repair", effect: "change", tools: ["check_health", "deep_check"] },
  { id: "batch", effect: "change", tools: ["batch"] },
];

const TOOLS: Record<string, string> = W.history.tools;

/** A row's kind in words. A tool this app does not know goes by its own name. */
export function kindOf(row: HistoryRow): { word: string; effect: Effect } {
  if (row.kind === "recall")
    return { word: W.history.kinds.recall, effect: "recall" };
  const kind = KINDS.find((k) => k.tools.includes(row.tool));
  return kind
    ? {
        word: TOOLS[row.tool] ?? W.history.kinds[kind.id],
        effect: kind.effect,
      }
    : { word: row.tool, effect: "change" };
}

/** What narrows the list. */
export interface Filter {
  q: string;
  /** One of `KINDS`, "write" for all of them but the recall, or "all". */
  kind: "all" | "write" | Kind["id"];
  /** An agent's id; empty for all. */
  agent: string;
}

export const NO_FILTER: Filter = { q: "", kind: "all", agent: "" };

export const isNarrowed = (f: Filter) =>
  f.q.trim() !== "" || f.kind !== "all" || f.agent !== "";

/** Whether recalls would be in the list, had they been recorded. */
export const showsRecalls = (f: Filter) =>
  f.kind === "all" || f.kind === "recall";

/** The query of one page of the list. */
export function listQuery(
  f: Filter,
  before: string | null = null,
  limit = PAGE,
): Record<string, string> {
  const kind = KINDS.find((k) => k.id === f.kind);
  const query: Record<string, string> = {
    // The recalls are asked for by their tools: `kind=recall` is what the dashboard of an
    // earlier version sends, and its answer has neither a cursor nor what is recorded.
    kind: f.kind === "all" || f.kind === "recall" ? "all" : "write",
    limit: String(limit),
  };
  if (kind) query.tool = kind.tools.join(",");
  if (f.agent) query.agent = f.agent;
  if (f.q.trim()) query.q = f.q.trim();
  if (before !== null) query.before = before;
  return query;
}

/** Whether the service that answered knows of writes: an older one ignores what it is asked. */
export const isHistory = (page: Partial<HistoryPage>): page is HistoryPage =>
  !!page.recording && Array.isArray(page.rows);

/** The rows shown so far with the next page after them, each row once. The two kinds are
 * numbered apart, so an id alone does not name a row. */
export function appendRows(
  shown: HistoryRow[],
  page: HistoryRow[],
): HistoryRow[] {
  const seen = new Set(shown.map(rowKey));
  return [...shown, ...page.filter((r) => !seen.has(rowKey(r)))];
}
