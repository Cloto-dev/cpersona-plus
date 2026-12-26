import { expect, it } from "vitest";
import pyproject from "../../src-tauri/runtime/pyproject.toml?raw";
import { W } from "../words";
import { en } from "../words/en";

const WORDS = W.health;
const {
  agents: AGENTS,
  facts: FACTS,
  findings: FINDINGS,
  groups: GROUPS,
  severity: SEVERITY,
} = WORDS;

/** The version of CPersona the types below were read from: each `"type"` of a finding in its
 *  `checks.py` and the modules beside that. */
const READ_FROM = "2.7.0b2";
/** Every type CPersona's checks give, and the two its look for updates gives. */
const TYPES = `
anonymous_source block_index_absent block_index_behind block_index_unusable
block_log_without_index check_crashed coarse_index_absent coarse_index_dimension_drift
coarse_index_log_refused coarse_index_tail_grown coarse_index_unusable
dedup_msg_id_index_missing directory_reachable_by_other_accounts discord_mention
duplicate_content embedding_backend_held embedding_backend_misconfigured
embedding_backend_not_probed embedding_backend_unencrypted embedding_backend_unreachable
embedding_dimension_mismatch embedding_model_mismatch
empty_content episode_timestamp_format_drift file_reachable_by_other_accounts folder_cycle
folder_empty folder_member_dangling folder_member_scope folder_orphan folder_too_deep
folder_unfiled fts_integrity_failure future_episode_timestamp future_timestamp invalid_json
invalid_source_type invalid_timestamp memory_annotation missing_blocks
missing_episode_start_time missing_nodes missing_profile no_local_vector_fallback
nonfinite_embedding null_embedding null_episode_embedding operating_context_parse_error
operating_context_summary_oversized oversized_content oversized_profile
project_id_naming_drift schema_object_drift schema_version_mismatch sqlite_integrity_failure
stale_pending_tasks timestamp_format_drift update_available vector_index_absent
vector_index_dimension_drift vector_index_log_refused vector_index_tail_grown
vector_index_unusable version_yanked`
  .trim()
  .split(/\s+/);

it("has a name for each type of finding, and for no other", () => {
  // When this fails, compare the types with those of the version the app installs now.
  expect(pyproject).toContain(`"cpersona[embedding]==${READ_FROM}"`);
  expect(TYPES).toHaveLength(64);
  const named = Object.keys(FINDINGS);
  expect(named.sort()).toEqual([...TYPES].sort());
  // Two of the same name would be told as one row.
  for (const names of [FINDINGS, en.health.findings])
    expect(new Set(Object.values(names)).size).toBe(named.length);
});

it("says each thing in one short line without a full stop", () => {
  const all = [FINDINGS, WORDS, GROUPS, FACTS, AGENTS, SEVERITY].flatMap((of) =>
    Object.values(of).filter((v) => typeof v === "string"),
  );
  expect(all.length).toBeGreaterThan(100);
  expect(all.filter((s) => s.length > 40 || s.includes("。"))).toEqual([]);
});

it("tells the time of the last check, with its day when that is not today", () => {
  const at = new Date(2026, 11, 25, 13, 49);
  const now = (day: number, month = 11) => new Date(2026, month, day, 23, 59);
  expect(WORDS.lastChecked(at, now(25))).toMatch(/今日13:49$/);
  expect(WORDS.lastChecked(at, now(26))).toMatch(/[^日]12-25 13:49$/);
  expect(WORDS.lastChecked(at, now(25, 10))).toMatch(/[^日]12-25 13:49$/);
});
