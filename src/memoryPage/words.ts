// Every Japanese text of the page that shows one memory or one episode, and of what leads
// to it on the graph. The tests refer to them by name, so that a text can be reworded here
// alone.
export const WORDS = {
  /** Where the way back leads. */
  to: {
    list: "すべての記憶",
    episodes: "すべてのエピソード",
    search: "検索結果",
    overview: "概要",
    network: "グラフビュー",
  },
  previous: "前の記憶",

  copy: "本文をコピー",
  copied: "コピーしました",
  copyFailed: "コピーに失敗しました",
  onGraph: "グラフビューで表示",

  stored: "保存日時",
  recalls: "想起回数",
  lastRecalled: "最終想起日時",
  lock: "ロック",
  locked: "ロック中",
  unlocked: "ロックなし",
  project: "プロジェクト",
  channel: "チャンネル",
  started: "開始日時",
  ended: "終了日時",
  keywords: "キーワード",
  number: "記録番号",

  similar: "類似する記憶",
  noSimilar: "類似する記憶はありません",
  noVector: "埋め込みがないため類似する記憶を表示できません",
  similarFailed: "読み込みに失敗しました",

  /** What is said in the place of the record. */
  instead: {
    memory: {
      gone: "この記憶は削除済みのため見つかりません",
      failed: "記憶の読み込みに失敗しました",
      loading: "記憶を読み込み中…",
    },
    episode: {
      gone: "このエピソードは削除済みのため見つかりません",
      failed: "エピソードの読み込みに失敗しました",
      loading: "エピソードを読み込み中…",
    },
  },

  /** Without a reason: it can be past the number shown, or newer than what is drawn. */
  notDrawn: "この記憶はグラフビューに表示されていません",
};
