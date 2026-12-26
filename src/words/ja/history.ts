// What the history says, in Japanese.
import { fmt } from "../../format";

const of = (n: number) => `${fmt(n)}件`;

export const history = {
  title: "履歴",
  back: "すべての履歴",
  filter: "質問文か記録番号(例: mem:12)で絞り込み",
  kind: "種類",
  agent: "エージェント",
  all: "すべて",
  allWrites: "書き込み",
  clear: "絞り込みを解除",
  reload: "再読み込み",
  today: "今日",
  yesterday: "昨日",
  everyAgent: "すべてのエージェント",

  loading: "履歴を読み込み中…",
  loadingPage: "読み込み中…",
  nothingYet: "履歴はありません",
  noMatch: "一致する履歴はありません",
  tooOld: "実行中のCPersonaのバージョンが古いため表示できません",
  recallsOff: "想起の記録はオフになっています",
  toRecording: "設定を開く",
  dropped: "記録に失敗した書き込みがあります",
  moreFailed: "続きの読み込みに失敗しました",
  pageFailed: "読み込みに失敗しました",

  noQuestion: "質問文なし",
  deleted: "削除済みの記録",
  unreadable: "削除済み、または表示権限のない記録",
  profile: "プロフィール",
  deep: "広範囲の想起",
  returnedIt: "結果に含む",
  candidateOnly: "候補のみ",

  stagesTitle: "候補から結果まで",
  stages: {
    candidates: "見つかった候補",
    passed: "関連度が基準以上",
    kept: "関連度の急落より上",
    returned: "結果",
  },
  items: "まとめた結果",
  left: "結果に含めなかった候補",
  none: "なし",
  showAll: "すべて表示",
  score: (score: string) => `関連度${score}`,
  reserved: "別枠で追加",
  belowGate: "関連度が基準未満",
  /** What is said of one record, its score first. */
  noted: (notes: string[]) => notes.join("、"),
  reasons: {
    score: (score: string, threshold: string) =>
      `関連度${score}が基準${threshold}未満`,
    gate: "関連度が基準未満",
    smallProfile: "記憶の少ないエージェント",
    unscored: "関連度の計算なし",
    drop: "関連度の急落より下",
    count: "件数の上限を超過",
    bundled: "別の結果に統合済み",
  },

  question: "質問文",
  change: "変更された内容",
  content: "現在の内容",
  records: "対象の記録",
  recordHistory: "この記録の履歴",
  wholeHistory: (ref: string) => `${ref}の履歴をすべて表示`,
  restOfRefs: (n: number | null) =>
    n === null
      ? "一部の記録の番号は保存されていません"
      : `その他${of(n)}の番号は保存されていません`,
  notKept: "変更前の本文は履歴に残りません",
  gone: "この記録は削除済みです",
  sameExists: "同じ内容の記憶が保存済みのため、新しい記憶は保存していません",
  truncated: "長さの上限を超えた部分は保存していません",

  facts: {
    via: "書き込み経路",
    chars: "文字数",
    lock: "ロック",
    folder: "フォルダー",
    declared: "関係",
    counts: "件数",
    ops: "操作",
    folderOps: "フォルダーの操作",
    skipped: "スキップ",
  },
  locked: "ロック中",
  unlocked: "ロックなし",
  lockedToo: "保存と同時にロック",
  filed: "設定済み",
  via: {
    mcp: "AIアプリ",
    gateway: "AIアプリ(まとめツール)",
    batch: "アプリまたはコマンドの一括操作",
    checkup: "点検用コマンド",
  },

  /** The amounts told in one line, in this order. */
  counted: {
    memories: (n: number) => `記憶${of(n)}`,
    episodes: (n: number) => `エピソード${of(n)}`,
    profiles: (n: number) => `プロフィール${of(n)}`,
    entities: (n: number) => `エンティティ${of(n)}`,
    aliases: (n: number) => `別名${of(n)}`,
    mentions: (n: number) => `言及${of(n)}`,
    relations: (n: number) => `関係${of(n)}`,
    folders: (n: number) => `フォルダー${of(n)}`,
    retracted: (n: number) => `取り消し${of(n)}`,
    add: (n: number) => `追加${of(n)}`,
    update: (n: number) => `変更${of(n)}`,
    delete: (n: number) => `削除${of(n)}`,
    lock: (n: number) => `ロック${of(n)}`,
    unlock: (n: number) => `ロック解除${of(n)}`,
  },
  /** Beside a recall in the list, where there is little room. */
  found: of,
  count: of,
  /** Several amounts in one line. */
  list: (amounts: string[]) => amounts.join("、"),

  kinds: {
    recall: "想起",
    store: "保存",
    update: "変更",
    delete: "削除",
    episode: "エピソード",
    profile: "プロフィール",
    lock: "ロック",
    declare: "関係の登録",
    folders: "フォルダー",
    merge: "統合",
    import: "取り込み",
    export: "書き出し",
    repair: "修復",
    batch: "一括実行",
  },
  /** What a tool did, where its kind is wider than that. */
  tools: {
    unlock_memory: "ロック解除",
    delete_episode: "削除",
  },

  /** What a write did. A `what` is one of the amounts above, or a list of them; it is empty
   *  where none was kept. */
  done: {
    profile: "プロフィールを更新",
    declared: (what: string) => (what ? `${what}を登録` : "関係を更新"),
    retracted: (n: number) => `登録${of(n)}を取り消し`,
    filed: (n: number) => `${of(n)}の記録を整理`,
    folders: (what: string) =>
      what ? `フォルダーを整理(${what})` : "フォルダーを整理",
    copied: (from: string, to: string) => `${from}の記憶を${to}にコピー`,
    moved: (from: string, to: string) => `${from}の記憶を${to}に移動`,
    imported: (what: string) => (what ? `${what}を取り込み` : "取り込み"),
    exported: (what: string) => (what ? `${what}を書き出し` : "書き出し"),
    erased: (agent: string) => `${agent}のデータをすべて削除`,
    erasedAll: "すべてのエージェントのデータをすべて削除",
    repaired: (n: number) => (n > 0 ? `${of(n)}を修復` : "修復"),
    batch: (what: string) => what || "一括操作",
  },
};
