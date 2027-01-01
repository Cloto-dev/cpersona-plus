import { describe, expect, it } from "vitest";
import { W } from "../words";
import {
  agentsOf,
  findingsOf,
  groupsOf,
  type Issue,
  type State,
  sizeText,
  verdictOf,
} from "./data";

const WORDS = W.health;
const { count, facts: FACTS, groups: GROUPS, severity: SEVERITY } = WORDS;
const FINDINGS: Record<string, string> = WORDS.findings;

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

  it("have a number only where the service tells one, or tells of each thing by itself", () => {
    // As the service answers: these keys and no other, with null for what is not told.
    const issue = (type: string, severity: string, count: number | null) => ({
      check: "why",
      type,
      severity,
      count,
      hint: null,
    });
    const file = issue("file_reachable_by_other_accounts", "warn", null);
    const index = issue("vector_index_unusable", "warn", null);
    const unfiled = issue("folder_unfiled", "info", null);
    expect(
      found(
        issue("duplicate_content", "warn", null),
        index,
        index,
        file,
        file,
        issue("directory_reachable_by_other_accounts", "warn", null),
        issue("null_embedding", "info", 170),
        unfiled,
        unfiled,
      ).map(({ label, count }) => [label, count]),
    ).toEqual([
      [FINDINGS.duplicate_content, null],
      [FINDINGS.vector_index_unusable, null],
      [FINDINGS.file_reachable_by_other_accounts, 2],
      [FINDINGS.directory_reachable_by_other_accounts, 1],
      [FINDINGS.null_embedding, 170],
      // Two projects with any number of records each, not two records.
      [FINDINGS.folder_unfiled, null],
    ]);
  });

  it("are one row where they are called the same, and else apart", () => {
    const drift = { type: "schema_object_drift", severity: "warn" };
    expect(found(drift, drift, drift)).toEqual([
      { severity: "warn", label: FINDINGS.schema_object_drift, count: 3 },
    ]);
    const bad = { type: "nonfinite_embedding", severity: "info" };
    const label = FINDINGS.nonfinite_embedding;
    expect(
      found(
        { ...bad, count: 5 },
        { ...bad, count: 6 },
        { ...bad, count: 2, severity: "warn" },
      ),
    ).toEqual([
      { severity: "warn", label, count: 2 },
      { severity: "info", label, count: 11 },
    ]);
    // A sum that lacks a part would be a wrong number.
    for (const counts of [
      [5, null, 6],
      [null, 5, 6],
    ])
      expect(found(...counts.map((count) => ({ ...bad, count })))).toEqual([
        { severity: "info", label, count: null },
      ]);
  });

  it("have their own id where the app does not know them, and count as a problem where that is not told", () => {
    expect(found({ type: "constructor" })).toEqual([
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
      ].join("、"),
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
