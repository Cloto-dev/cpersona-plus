// What the screen for the store's state shows, worked out from what /api/v1/state and
// /api/v1/health answer. Both leave out what this viewer may not see, and what is left out
// or null has no row, but where its absence is what there is to tell.
import { hm, parseStored, ymd } from "../format";
import { W } from "../words";

const { count, facts: FACTS, groups: GROUPS } = W.health;

export type Severity = "critical" | "warn" | "info";

interface Records {
  total: number;
  /** Those a search by meaning cannot find. */
  without_embedding: number;
}

interface Calibration {
  /** The file is there and could not be read. */
  unreadable?: boolean;
  embedding_model?: string | null;
  embedding_dim?: number | null;
  scoring_version?: string | null;
  global_threshold?: number | null;
  global_fused_gate?: number | null;
  calibrated_at?: string | null;
  agents?: AgentValues[];
}

/** An agent's own values; null where it takes the one for all. */
export interface AgentValues {
  agent: string;
  threshold: number | null;
  fused_gate: number | null;
}

/** What /api/v1/state answers. */
export interface State {
  memories: Records;
  episodes: Records;
  schema: number | null;
  /** null when nothing was measured yet. */
  calibration: Calibration | null;
  /** Left out for a viewer who does not read every agent. */
  files?: {
    size: number | null;
    wal: number | null;
    last_write: string | null;
    /** The size of each index file; null where there is none. */
    indexes: Record<"memories" | "episodes" | "blocks", number | null>;
  };
}

/** What /api/v1/health answers of one thing it found. It has more, which nothing here is
 *  made of; what else CPersona's own check knows of a finding, it leaves out. */
export interface Issue {
  type: string;
  severity?: string;
  /** null where the check does not count, or counts under another name. */
  count?: number | null;
}

export interface HealthAnswer {
  issues: Issue[];
}

export interface Finding {
  severity: Severity;
  label: string;
  count: number | null;
}

/** A Map, as a type could be spelled like something every object has. */
const NAMES = new Map(Object.entries(W.health.findings));
const CHECKS = new Map(Object.entries(W.health.checks));

/** What a repaired check is called, or null for one this app does not know. */
export const checkName = (check: string): string | null =>
  CHECKS.get(check) ?? NAMES.get(check) ?? null;

/** Those told of one by one, each finding being of one file, folder, object or check. The
 *  others are of records, of which one finding without a count can have any number. */
const SINGLE = new Set([
  "check_crashed",
  "directory_reachable_by_other_accounts",
  "file_reachable_by_other_accounts",
  "schema_object_drift",
]);

const WORST: Severity[] = ["critical", "warn", "info"];

/** One this app does not know counts as a problem: nothing says that it is none. */
const severityOf = (issue: Issue): Severity =>
  WORST.find((s) => s === issue.severity) ?? "warn";

/** What is called the same is one row, as a check can tell of each file, agent or table by
 *  itself. Its number is of what the name says, so there is none where one of them has none.
 *  The worst comes first, else in the order they were told. */
export function findingsOf({ issues }: HealthAnswer): Finding[] {
  const rows = new Map<string, Finding>();
  for (const issue of issues) {
    const severity = severityOf(issue);
    // A finding of a newer CPersona has no name here, and is better told by its own than not.
    const label = NAMES.get(issue.type) ?? issue.type;
    const n = issue.count ?? (SINGLE.has(issue.type) ? 1 : null);
    const key = `${severity} ${label}`;
    const row = rows.get(key);
    if (!row) rows.set(key, { severity, label, count: n });
    else row.count = row.count === null || n === null ? null : row.count + n;
  }
  return [...rows.values()].sort(
    (a, b) => WORST.indexOf(a.severity) - WORST.indexOf(b.severity),
  );
}

/** The answer to whether something is wrong. What is only to be known of is not. */
export function verdictOf(findings: Finding[]): {
  warn: boolean;
  text: string;
} {
  if (findings.every((f) => f.severity === "info"))
    return { warn: false, text: W.health.healthy };
  const text = W.health.verdict(
    WORST.map((severity) => ({
      severity,
      n: findings.filter((f) => f.severity === severity).length,
    })).filter(({ n }) => n),
  );
  return { warn: true, text };
}

export interface Fact {
  name: string;
  value: string;
  /** The value is a problem, which the process screen can put right. */
  lacks?: boolean;
}

export interface Group {
  name: string;
  facts: Fact[];
  /** What is said where there are no facts. */
  line?: { text: string; warn: boolean };
}

const UNITS = ["KB", "MB", "GB", "TB"];

/** A file's size in the decimal units the app gives a download's in. */
export function sizeText(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  let n = bytes / 1000;
  let unit = 0;
  // By what would be shown, so that no size is "1000.0 KB".
  while (n >= 999.95 && unit < UNITS.length - 1) {
    n /= 1000;
    unit += 1;
  }
  return `${n.toFixed(1)} ${UNITS[unit]}`;
}

/** A time with its year: a store can be old. */
function timeText(stored: string): string {
  const at = parseStored(stored);
  return at ? `${ymd(at)} ${hm(at)}` : stored;
}

export const thresholdText = (n: number) => n.toFixed(3);
/** Of ranks, a gate is a few hundredths: three places would show two agents' as one. */
export const gateText = (n: number) => n.toFixed(4);

/** A row, or none where there is nothing to give. */
function row<T>(
  name: string,
  value: T | null | undefined,
  text: (value: T) => string,
): Fact[] {
  return value === null || value === undefined
    ? []
    : [{ name, value: text(value) }];
}

const records = (
  name: string,
  without: string,
  of: Records | undefined,
): Fact[] => [
  ...row(name, of?.total, count),
  ...row(without, of?.without_embedding, count).map((fact) => ({
    ...fact,
    lacks: !!of?.without_embedding,
  })),
];

const index = (name: string, bytes: number | null): Fact => ({
  name,
  value: bytes === null ? FACTS.noIndex : sizeText(bytes),
});

function calibration(c: Calibration | null | undefined): Group {
  const name = GROUPS.calibration;
  if (!c)
    return {
      name,
      facts: [],
      line: { text: FACTS.noCalibration, warn: false },
    };
  if (c.unreadable)
    return {
      name,
      facts: [],
      line: { text: FACTS.calibrationUnreadable, warn: true },
    };
  const text = (s: string) => s;
  return {
    name,
    facts: [
      ...row(FACTS.calibrated, c.calibrated_at, timeText),
      ...row(FACTS.model, c.embedding_model, (model) =>
        c.embedding_dim ? FACTS.modelOf(model, c.embedding_dim) : model,
      ),
      ...row(FACTS.threshold, c.global_threshold, thresholdText),
      ...row(FACTS.gate, c.global_fused_gate, gateText),
      ...row(FACTS.scoring, c.scoring_version, text),
    ],
  };
}

export function groupsOf(state: State): Group[] {
  const { files } = state;
  const groups: Group[] = [
    {
      name: GROUPS.records,
      facts: [
        ...records(FACTS.memories, FACTS.memoriesWithout, state.memories),
        ...records(FACTS.episodes, FACTS.episodesWithout, state.episodes),
      ],
    },
    {
      name: GROUPS.files,
      facts: [
        ...row(FACTS.schema, state.schema, FACTS.version),
        ...row(FACTS.size, files?.size, sizeText),
        ...row(FACTS.wal, files?.wal, sizeText),
        ...row(FACTS.written, files?.last_write, timeText),
        ...(files?.indexes
          ? [
              index(FACTS.indexMemories, files.indexes.memories),
              index(FACTS.indexEpisodes, files.indexes.episodes),
              index(FACTS.indexBlocks, files.indexes.blocks),
            ]
          : []),
      ],
    },
    calibration(state.calibration),
  ];
  return groups.filter((g) => g.facts.length || g.line);
}

export const agentsOf = (state: State): AgentValues[] =>
  state.calibration?.agents ?? [];

/** Of a long list of agents, how many are shown before the user asks for the rest. */
export const FIRST_AGENTS = 8;
