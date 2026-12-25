import { describe, expect, it } from "vitest";
import {
  agentsOf,
  findingsOf,
  groupsOf,
  type Issue,
  type State,
  sizeText,
  verdictOf,
} from "./data";
import {
  count,
  FACTS,
  FINDINGS,
  GROUPS,
  SEVERITY,
  TABLES,
  WORDS,
} from "./words";

const found = (...issues: Issue[]) => findingsOf({ issues });

describe("the findings", () => {
  it("come the worst first, and else as they were told", () => {
    const type = (type: string, severity: string) => ({ type, severity });
    expect(
      found(
        type("null_embedding", "warn"),
        type("anonymous_source", "info"),
        type("folder_cycle", "critical"),
        type("empty_content", "warn"),
        type("schema_version_mismatch", "critical"),
      ).map((f) => f.label),
    ).toEqual(
      [
        "folder_cycle",
        "schema_version_mismatch",
        "null_embedding",
        "empty_content",
        "anonymous_source",
      ].map((t) => FINDINGS[t]),
    );
  });

  it("have their number, by whichever name it goes", () => {
    const n = (more: Partial<Issue>) =>
      found({ type: "duplicate_content", severity: "warn", ...more })[0].count;
    expect(n({ count: 3 })).toBe(3);
    expect(n({ total_extra: 4 })).toBe(4);
    expect(n({ unfiled: 5 })).toBe(5);
    expect(n({ count: null })).toBe(null);
    expect(n({})).toBe(null);
  });

  it("are one row where they are called the same, and else apart", () => {
    const drift = { type: "schema_object_drift", severity: "warn" };
    expect(found(drift, drift, drift)).toEqual([
      { severity: "warn", label: FINDINGS.schema_object_drift, count: 3 },
    ]);
    const index = { type: "vector_index_tail_grown", severity: "info" };
    const label = FINDINGS.vector_index_tail_grown;
    expect(
      found(
        { ...index, table: "memories", count: 2 },
        { ...index, table: "episodes", count: 5 },
        { ...index, table: "episodes", count: 6 },
        { ...index, table: "memories", count: 2, severity: "warn" },
      ),
    ).toEqual([
      { severity: "warn", label: label + TABLES.memories, count: 2 },
      { severity: "info", label: label + TABLES.memories, count: 2 },
      { severity: "info", label: label + TABLES.episodes, count: 11 },
    ]);
  });

  it("have their own id where the app does not know them, and count as a problem where that is not told", () => {
    expect(found({ type: "constructor", table: "memories" })).toEqual([
      {
        severity: "warn",
        label: "constructor",
        count: null,
      },
    ]);
    expect(found({ type: "new_kind", severity: "grave" })[0]).toEqual({
      severity: "warn",
      label: "new_kind",
      count: null,
    });
  });
});

describe("the verdict", () => {
  const of = (...severities: string[]) =>
    verdictOf(
      found(...severities.map((severity, i) => ({ type: `t${i}`, severity }))),
    );
  it("counts what is wrong, the worst first, and leaves out what there is none of", () => {
    expect(of("info", "warn", "critical", "info")).toEqual({
      warn: true,
      text: [
        SEVERITY.critical + count(1),
        SEVERITY.warn + count(1),
        SEVERITY.info + count(2),
      ].join(WORDS.separator),
    });
    expect(of("warn")).toEqual({ warn: true, text: SEVERITY.warn + count(1) });
    expect(of("critical").warn).toBe(true);
  });
  it("is good where there is nothing but news", () => {
    for (const verdict of [of(), of("info", "info")])
      expect(verdict).toEqual({ warn: false, text: WORDS.healthy });
  });
});

const STATE: State = {
  memories: { total: 1284, without_embedding: 0 },
  episodes: { total: 96, without_embedding: 12 },
  schema: 21,
  calibration: {
    embedding_model: "bge-m3",
    embedding_dim: 1024,
    scoring_version: "s1",
    global_threshold: 0.41249,
    global_fused_gate: 0.01612,
    calibrated_at: "2026-12-18T00:12:00+00:00",
    agents: [{ agent: "a", threshold: null, fused_gate: 0.0158 }],
  },
  files: {
    size: 13_002_752,
    wal: null,
    last_write: "2026-12-21T04:47:00+00:00",
    indexes: { memories: 5_259_264, episodes: 384_000, blocks: null },
  },
};
/** The rows of the group called `name`, and what it says instead. */
const group = (state: State, name: string) => {
  const g = groupsOf(state).find((g) => g.name === name);
  return (
    g && [...g.facts.map((f) => [f.name, f.value]), ...(g.line ? [g.line] : [])]
  );
};

describe("the facts", () => {
  it("give the store's records, and mark those without a vector", () => {
    expect(groupsOf(STATE)[0].facts).toEqual([
      { name: FACTS.memories, value: "1,284件" },
      { name: FACTS.memoriesWithout, value: "0件", lacks: false },
      { name: FACTS.episodes, value: "96件" },
      { name: FACTS.episodesWithout, value: "12件", lacks: true },
    ]);
  });

  it("leave out what is not told, but say that an index file is not there", () => {
    expect(group(STATE, GROUPS.files)).toEqual([
      [FACTS.schema, "バージョン21"],
      [FACTS.size, "13.0 MB"],
      [FACTS.written, "2026-12-21 13:47"],
      [FACTS.indexMemories, "5.3 MB"],
      [FACTS.indexEpisodes, "384.0 KB"],
      [FACTS.indexBlocks, FACTS.noIndex],
    ]);
    // Who does not read every agent is told nothing of the files.
    const { files: _, ...narrow } = STATE;
    expect(group(narrow, GROUPS.files)).toEqual([
      [FACTS.schema, "バージョン21"],
    ]);
    expect(group({ ...narrow, schema: null }, GROUPS.files)).toBe(undefined);
  });

  it("give the calibration, or say that there is none or that it cannot be read", () => {
    expect(group(STATE, GROUPS.calibration)).toEqual([
      [FACTS.calibrated, "2026-12-18 09:12"],
      [FACTS.model, "bge-m3 (1024次元)"],
      [FACTS.threshold, "0.412"],
      [FACTS.gate, "0.0161"],
      [FACTS.scoring, "s1"],
    ]);
    const said = (calibration: State["calibration"]) =>
      group({ ...STATE, calibration }, GROUPS.calibration);
    expect(said(null)).toEqual([{ text: FACTS.noCalibration, warn: false }]);
    expect(said({ unreadable: true })).toEqual([
      { text: FACTS.calibrationUnreadable, warn: true },
    ]);
    // Only the agents' own values are told to who does not read every agent.
    expect(said({ agents: [] })).toBe(undefined);
  });

  it("give each agent's own values, of a calibration that can be read", () => {
    expect(agentsOf(STATE)).toHaveLength(1);
    expect(agentsOf({ ...STATE, calibration: null })).toEqual([]);
    expect(agentsOf({ ...STATE, calibration: { unreadable: true } })).toEqual(
      [],
    );
  });
});

it("gives a size in the unit that suits it", () => {
  expect(
    [0, 999, 1000, 999_949, 999_950, 12_400_000, 3.2e9, 5e15].map(sizeText),
  ).toEqual([
    "0 B",
    "999 B",
    "1.0 KB",
    "999.9 KB",
    "1.0 MB",
    "12.4 MB",
    "3.2 GB",
    "5000.0 TB",
  ]);
});
