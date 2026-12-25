// Everything the screen for the store's state says, in one place.
import { fmt, hm, when, ymd } from "../format";

export type Severity = "critical" | "warn" | "info";

export const SEVERITY: Record<Severity, string> = {
  critical: "重大",
  warn: "注意",
  info: "お知らせ",
};

export const count = (n: number) => `${fmt(n)}件`;

/** When the store was last checked. */
function lastChecked(at: Date, now: Date): string {
  const day = ymd(at) === ymd(now) ? `今日${hm(at)}` : when(at);
  return `最終確認: ${day}`;
}

export const WORDS = {
  title: "記録先の状態",
  checking: "確認中…",
  healthy: "問題は見つかりませんでした",
  /** Another check of the same store runs, which this app did not begin or gave up on. */
  busy: "別の確認を実行中です",
  busyLine: "完了後に再確認してください",
  checkFailed: "記録先の確認に失敗しました",
  factsFailed: "記録先の情報の取得に失敗しました",
  unreachable: "CPersonaサービスから応答がありません",
  reading: "記録先の情報を読み込み中…",
  recheck: "再確認",
  openProcess: "プロセスを開く",
  separator: "、",
  lastChecked,
  rest: (n: number) => `残り${count(n)}を表示`,
};

export const GROUPS = {
  records: "記録",
  files: "ファイル",
  calibration: "較正",
  agents: "エージェントごと",
};

export const FACTS = {
  memories: "記憶",
  memoriesWithout: "埋め込みのない記憶",
  episodes: "エピソード",
  episodesWithout: "埋め込みのないエピソード",
  schema: "スキーマ",
  version: (n: number) => `バージョン${n}`,
  size: "ファイルサイズ",
  wal: "WALファイル",
  written: "最終書き込み",
  indexMemories: "記憶の索引ファイル",
  indexEpisodes: "エピソードの索引ファイル",
  indexBlocks: "ブロックの索引ファイル",
  noIndex: "なし",
  calibrated: "計測日時",
  model: "モデル",
  dimension: (n: number) => `${n}次元`,
  threshold: "全体の閾値",
  gate: "全体の融合ゲート",
  scoring: "スコアのバージョン",
  noCalibration: "較正の記録はありません",
  calibrationUnreadable: "較正ファイルの読み取りに失敗しました",
};

export const AGENTS = {
  agent: "エージェント",
  threshold: "閾値",
  gate: "融合ゲート",
  /** The agent has none of its own. */
  inherited: "全体の値",
};

/** What a finding is about, where it is told for the memories and the episodes apart. */
export const TABLES: Record<string, string> = {
  memories: "(記憶)",
  episodes: "(エピソード)",
};

/** What each type of finding is called. */
export const FINDINGS: Record<string, string> = {
  anonymous_source: "保存元が空の記憶",
  block_index_absent: "ブロックの索引ファイルがありません",
  block_index_behind: "ブロックの索引ファイルが最新ではありません",
  block_index_unusable: "ブロックの索引ファイルを使用できません",
  block_log_without_index: "不要なブロック変更ログの記録",
  check_crashed: "実行に失敗した確認項目",
  coarse_index_absent: "概算索引ファイルがありません",
  coarse_index_dimension_drift: "概算索引と埋め込みの次元の不一致",
  coarse_index_log_refused: "概算索引の変更ログを使用できません",
  coarse_index_tail_grown: "概算索引に未反映の記憶の増加",
  coarse_index_unusable: "概算索引ファイルを使用できません",
  dedup_msg_id_index_missing: "重複防止用の索引がありません",
  directory_reachable_by_other_accounts:
    "別のアカウントからアクセスできるフォルダ",
  discord_mention: "Discordのメンション記号を含む記憶",
  duplicate_content: "内容が重複する記憶",
  embedding_backend_misconfigured: "埋め込みサーバーの設定エラー",
  embedding_backend_not_probed: "埋め込みサーバーの応答は未確認です",
  embedding_backend_unreachable: "埋め込みサーバーに接続できません",
  embedding_dimension_mismatch: "次元が一致しない埋め込み",
  embedding_model_mismatch: "別のモデルで作成した埋め込み",
  empty_content: "本文が空の記憶",
  episode_timestamp_format_drift: "日時の形式が異なるエピソード",
  file_reachable_by_other_accounts: "別のアカウントからアクセスできるファイル",
  folder_cycle: "循環しているフォルダ",
  folder_empty: "空のフォルダ",
  folder_member_dangling: "存在しない記録またはフォルダへの分類",
  folder_member_scope: "別のエージェントのフォルダへの分類",
  folder_orphan: "親フォルダがないフォルダ",
  folder_too_deep: "階層の上限を超えたフォルダ",
  folder_unfiled: "フォルダに未分類の記録",
  fts_integrity_failure: "全文検索の索引の破損",
  future_episode_timestamp: "未来の日時のエピソード",
  future_timestamp: "未来の日時の記憶",
  invalid_json: "保存元または付加情報の形式エラー",
  invalid_source_type: "保存元の種類が無効な記憶",
  invalid_timestamp: "日時が無効な記憶",
  memory_annotation: "想起時の注記を含む記憶",
  missing_blocks: "ブロックのない記録",
  missing_episode_start_time: "開始日時のないエピソード",
  missing_nodes: "分割した埋め込みのない長文の記録",
  missing_profile: "プロフィールのないエージェント",
  no_local_vector_fallback: "ローカルのベクトル検索は無効です",
  nonfinite_embedding: "値が無効な埋め込み",
  null_embedding: "埋め込みのない記憶",
  null_episode_embedding: "埋め込みのないエピソード",
  operating_context_parse_error: "運用設定ファイルの読み取りエラー",
  operating_context_summary_oversized: "運用設定の要約の文字数超過",
  oversized_content: "本文の文字数が上限を超えた記憶",
  oversized_profile: "文字数が上限を超えたプロフィール",
  project_id_naming_drift: "プロジェクト名の表記の不統一",
  schema_object_drift: "データベースの構成の不一致",
  schema_version_mismatch: "スキーマのバージョンの不一致",
  sqlite_integrity_failure: "データベースファイルの破損",
  stale_pending_tasks: "処理待ちのまま残っている作業",
  timestamp_format_drift: "日時の形式が異なる記憶",
  update_available: "CPersonaの新しいバージョンがあります",
  vector_index_absent: "ベクトル索引ファイルがありません",
  vector_index_dimension_drift: "ベクトル索引と埋め込みの次元の不一致",
  vector_index_log_refused: "ベクトル索引の変更ログを使用できません",
  vector_index_tail_grown: "ベクトル索引に未反映の記録の増加",
  vector_index_unusable: "ベクトル索引ファイルを使用できません",
  version_yanked: "公開が取り消されたCPersonaを使用中です",
};
