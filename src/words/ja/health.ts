// What the screen for the store's state says, in Japanese.
import { fmt, hm, when, ymd } from "../../format";
import type { Severity } from "../../health/data";

const count = (n: number) => `${fmt(n)}件`;

const severity: Record<Severity, string> = {
  critical: "重大",
  warn: "注意",
  info: "お知らせ",
};

/** When the store was last checked. */
function lastChecked(at: Date, now: Date): string {
  const day = ymd(at) === ymd(now) ? `今日${hm(at)}` : when(at);
  return `最終確認: ${day}`;
}

export const health = {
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
  lastChecked,
  rest: (n: number) => `残り${count(n)}を表示`,
  count,
  severity,
  /** How many findings there are of each severity, the worst first. */
  verdict: (found: { severity: Severity; n: number }[]) =>
    found.map((f) => `${severity[f.severity]}${count(f.n)}`).join("、"),

  groups: {
    records: "記録",
    files: "ファイル",
    calibration: "関連度の基準",
    agents: "エージェントごと",
  },

  facts: {
    memories: "記憶",
    memoriesWithout: "埋め込みのない記憶",
    episodes: "エピソード",
    episodesWithout: "埋め込みのないエピソード",
    schema: "データベースの構成",
    version: (n: number) => `バージョン${n}`,
    size: "ファイルサイズ",
    wal: "WALファイル",
    written: "最終書き込み",
    indexMemories: "記憶の索引ファイル",
    indexEpisodes: "エピソードの索引ファイル",
    indexBlocks: "本文区切りの索引ファイル",
    noIndex: "なし",
    calibrated: "計測日時",
    model: "モデル",
    /** A model, and how long its vectors are. */
    modelOf: (model: string, dimensions: number) =>
      `${model} (${dimensions}次元)`,
    threshold: "全体の基準",
    gate: "全体の統合順位の基準",
    scoring: "計算方法のバージョン",
    noCalibration: "関連度の基準は未調整です",
    calibrationUnreadable: "関連度の基準の読み取りに失敗しました",
  },

  agents: {
    agent: "エージェント",
    threshold: "基準",
    gate: "統合順位の基準",
    /** The agent has none of its own. */
    inherited: "全体の値",
  },

  /** What a check looks at, where a repair is told by its check and not by what it found. */
  checks: {
    block_index: "本文区切りの索引",
    coarse_index: "古い記録用の索引",
    dedup_msg_id_index: "重複防止用の索引",
    file_permissions: "ファイルのアクセス権",
    folder_integrity: "フォルダーの構成",
    fts_integrity: "キーワード検索の索引",
    schema_objects: "データベースの構成",
    vector_index: "ベクトル検索の索引",
  },

  /** What each type of finding is called. */
  findings: {
    anonymous_source: "保存元の情報が空の記憶",
    block_index_absent: "本文区切りの索引ファイルがない状態",
    block_index_behind: "本文区切りの索引が保存内容より古い状態",
    block_index_unusable: "本文区切りの索引の読み取り不可",
    block_log_without_index: "本文区切りの索引が無効で変更記録が有効な状態",
    check_crashed: "点検項目の実行失敗",
    coarse_index_absent: "古い記録用の索引ファイルがない状態",
    coarse_index_dimension_drift: "古い記録用の索引と記録の次元数不一致",
    coarse_index_log_refused: "古い記録用の索引の変更記録が読み取り不可",
    coarse_index_tail_grown: "古い記録用の索引に未反映の記録",
    coarse_index_unusable: "古い記録用の索引の読み取り不可",
    dedup_msg_id_index_missing: "重複防止用の索引がない状態",
    directory_reachable_by_other_accounts:
      "別のアカウントからアクセスできるフォルダー",
    discord_mention: "Discordのメンション記号を含む記憶",
    duplicate_content: "本文が同じ記憶",
    embedding_backend_held: "CEmbeddingの手動停止",
    embedding_backend_misconfigured: "埋め込みサーバーの設定の誤り",
    embedding_backend_not_probed: "埋め込みサーバーの応答未確認",
    embedding_backend_unencrypted:
      "別のコンピューターの埋め込みサーバーへの暗号化なしの通信",
    embedding_backend_unreachable: "埋め込みサーバーへの接続不可",
    embedding_dimension_mismatch: "次元数が異なる埋め込み",
    embedding_model_mismatch: "現在とは別のモデルで作成した埋め込み",
    empty_content: "本文が空の記憶",
    episode_timestamp_format_drift: "時刻の形式が不統一のエピソード",
    file_reachable_by_other_accounts:
      "別のアカウントからアクセスできるファイル",
    folder_cycle: "互いを含むフォルダー",
    folder_empty: "空のフォルダー",
    folder_member_dangling: "存在しない記録の分類が残るフォルダー",
    folder_member_scope: "別のエージェントのフォルダーにある記録",
    folder_orphan: "上位フォルダーが存在しないフォルダー",
    folder_too_deep: "階層が上限を超えたフォルダー",
    folder_unfiled: "フォルダーに未分類の記録",
    fts_integrity_failure: "キーワード検索の索引破損",
    future_episode_timestamp: "時刻が未来のエピソード",
    future_timestamp: "時刻が未来の記憶",
    invalid_json: "形式が不正な付加情報を持つ記憶",
    invalid_source_type: "保存元の種類が不正な記憶",
    invalid_timestamp: "時刻が不正な記憶",
    memory_annotation: "想起時の注釈が本文に混入した記憶",
    missing_blocks: "本文の区切りが未作成の記録",
    missing_episode_start_time: "開始時刻のないエピソード",
    missing_nodes: "長文の後半が検索対象外の記録",
    missing_profile: "プロフィールのないエージェント",
    no_local_vector_fallback: "外部ベクトル検索停止時に代わりの検索がない状態",
    nonfinite_embedding: "数値が不正な埋め込み",
    null_embedding: "埋め込みのない記憶",
    null_episode_embedding: "埋め込みのないエピソード",
    operating_context_parse_error: "運用情報ファイルの読み取り不可",
    operating_context_summary_oversized: "長さの目安を超えた運用情報の要約",
    oversized_content: "本文が長さの上限を超えた記憶",
    oversized_profile: "長さの目安を超えたプロフィール",
    project_id_naming_drift: "表記が不統一のプロジェクト名",
    schema_object_drift: "データベース構成の不一致",
    schema_version_mismatch: "データベースバージョンの不一致",
    sqlite_integrity_failure: "データベースファイルの破損",
    stale_pending_tasks: "未完了のまま残った処理",
    timestamp_format_drift: "時刻の形式が不統一の記憶",
    update_available: "CPersonaの新しいバージョン",
    vector_index_absent: "ベクトル検索の索引ファイルがない状態",
    vector_index_dimension_drift: "ベクトル検索の索引と記録の次元数不一致",
    vector_index_log_refused: "ベクトル検索の索引の変更記録が読み取り不可",
    vector_index_tail_grown: "ベクトル検索の索引に未反映の記録",
    vector_index_unusable: "ベクトル検索の索引の読み取り不可",
    version_yanked: "公開取り消し済みのCPersona",
  },
};
