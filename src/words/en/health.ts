// What the screen for the store's state says, in English.
import { fmt, hm, when, ymd } from "../../format";
import type { Severity } from "../../health/data";
import type { Words } from "../index";

/** When the store was last checked. */
function lastChecked(at: Date, now: Date): string {
  const day = ymd(at) === ymd(now) ? `today ${hm(at)}` : when(at);
  return `Last checked: ${day}`;
}

const found: Record<Severity, (n: number) => string> = {
  critical: (n) => `${fmt(n)} critical`,
  warn: (n) => `${fmt(n)} ${n === 1 ? "warning" : "warnings"}`,
  info: (n) => `${fmt(n)} info`,
};

export const health: Words["health"] = {
  title: "Store status",
  checking: "Checking…",
  healthy: "No problems found",
  busy: "Another check is running",
  busyLine: "Check again when it is done",
  checkFailed: "Could not check the store",
  factsFailed: "Could not get the store information",
  unreachable: "No response from the CPersona service",
  reading: "Loading the store information…",
  recheck: "Check again",
  openProcess: "Open Processes",
  lastChecked,
  rest: (n) => `Show ${fmt(n)} more`,
  // What is counted stands before it.
  count: fmt,
  severity: { critical: "Critical", warn: "Warning", info: "Info" },
  verdict: (of) => of.map((f) => found[f.severity](f.n)).join(", "),

  groups: {
    records: "Records",
    files: "Files",
    calibration: "Relevance thresholds",
    agents: "By agent",
  },

  facts: {
    memories: "Memories",
    memoriesWithout: "Memories without embeddings",
    episodes: "Episodes",
    episodesWithout: "Episodes without embeddings",
    schema: "Database schema",
    version: (n) => `Version ${n}`,
    size: "File size",
    wal: "WAL file",
    written: "Last write",
    indexMemories: "Memory index file",
    indexEpisodes: "Episode index file",
    indexBlocks: "Text block index file",
    noIndex: "None",
    calibrated: "Measured",
    model: "Model",
    modelOf: (model, dimensions) => `${model} (${dimensions} dimensions)`,
    threshold: "Overall threshold",
    gate: "Overall fused rank threshold",
    scoring: "Scoring method version",
    noCalibration: "The relevance thresholds are not calibrated",
    calibrationUnreadable: "Could not read the relevance thresholds",
  },

  agents: {
    agent: "Agent",
    threshold: "Threshold",
    gate: "Fused rank threshold",
    inherited: "Overall value",
  },

  checks: {
    block_index: "Text block index",
    coarse_index: "Index for older records",
    dedup_msg_id_index: "Index for preventing duplicates",
    file_permissions: "File permissions",
    folder_integrity: "Folder structure",
    fts_integrity: "Keyword search index",
    schema_objects: "Database schema",
    vector_index: "Vector search index",
  },

  findings: {
    anonymous_source: "Memories with an empty source",
    block_index_absent: "Missing text block index file",
    block_index_behind: "Text block index older than the stored content",
    block_index_unusable: "Unreadable text block index",
    block_log_without_index: "Text block index off while its change log is on",
    check_crashed: "Checks that failed to run",
    coarse_index_absent: "Missing index file for older records",
    coarse_index_dimension_drift:
      "Index for older records with different dimensions than the records",
    coarse_index_log_refused:
      "Unreadable change log of the index for older records",
    coarse_index_tail_grown: "Records not yet in the index for older records",
    coarse_index_unusable: "Unreadable index for older records",
    dedup_msg_id_index_missing: "Missing index for preventing duplicates",
    directory_reachable_by_other_accounts: "Folders other accounts can access",
    discord_mention: "Memories with Discord mention markup",
    duplicate_content: "Memories with the same content",
    embedding_backend_held: "CEmbedding stopped manually",
    embedding_backend_misconfigured: "Incorrect embedding server settings",
    embedding_backend_not_probed: "Embedding server response not checked",
    embedding_backend_unencrypted:
      "Unencrypted connection to an embedding server on another computer",
    embedding_backend_unreachable: "Embedding server cannot be reached",
    embedding_dimension_mismatch: "Embeddings with different dimensions",
    embedding_model_mismatch:
      "Embeddings made with a different model than the current one",
    empty_content: "Memories with no content",
    episode_timestamp_format_drift: "Episodes with inconsistent time formats",
    file_reachable_by_other_accounts: "Files other accounts can access",
    folder_cycle: "Folders that contain each other",
    folder_empty: "Empty folders",
    folder_member_dangling: "Folders that list records that do not exist",
    folder_member_scope: "Records in another agent's folder",
    folder_orphan: "Folders whose parent folder does not exist",
    folder_too_deep: "Folders nested deeper than the limit",
    folder_unfiled: "Records not in a folder",
    fts_integrity_failure: "Damaged keyword search index",
    future_episode_timestamp: "Episodes dated in the future",
    future_timestamp: "Memories dated in the future",
    invalid_json: "Memories with malformed metadata",
    invalid_source_type: "Memories with an invalid source type",
    invalid_timestamp: "Memories with an invalid time",
    memory_annotation: "Memories with recall annotations in their content",
    missing_blocks: "Records whose text is not divided into blocks",
    missing_episode_start_time: "Episodes without a start time",
    missing_nodes: "Long records whose later part is not searched",
    missing_profile: "Agents without a profile",
    no_local_vector_fallback:
      "No fallback for when the external vector search is stopped",
    nonfinite_embedding: "Embeddings with invalid numbers",
    null_embedding: "Memories without embeddings",
    null_episode_embedding: "Episodes without embeddings",
    operating_context_parse_error: "Unreadable operating information file",
    operating_context_summary_oversized:
      "Operating information summary over the suggested length",
    oversized_content: "Memories over the maximum length",
    oversized_profile: "Profiles over the suggested length",
    project_id_naming_drift: "Project names with inconsistent spelling",
    schema_object_drift: "Database schema mismatch",
    schema_version_mismatch: "Database version mismatch",
    sqlite_integrity_failure: "Damaged database file",
    stale_pending_tasks: "Tasks left unfinished",
    timestamp_format_drift: "Memories with inconsistent time formats",
    update_available: "New version of CPersona",
    vector_index_absent: "Missing vector search index file",
    vector_index_dimension_drift:
      "Vector search index with different dimensions than the records",
    vector_index_log_refused:
      "Unreadable change log of the vector search index",
    vector_index_tail_grown: "Records not yet in the vector search index",
    vector_index_unusable: "Unreadable vector search index",
    version_yanked: "Withdrawn version of CPersona",
  },
};
