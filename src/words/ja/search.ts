// What the search says, in Japanese.
import type { Dest } from "../../search/search";

/** Where the results are shown. */
const goes: Record<Dest, string> = {
  list: "記憶の一覧に表示",
  eps: "エピソードに表示",
  net: "グラフビューに表示",
};

/** How many are shown there. */
const found: Record<Dest, (n: number) => string> = {
  list: (n) => `記憶の一覧に${n}件`,
  eps: (n) => `エピソードに${n}件`,
  net: (n) => `グラフビューに${n}件`,
};

export const search = {
  bar: "検索",
  ask: "記憶を想起",
  best: "想起の上位",
  submit: "検索",
  goes,
  found,
  running: "検索中…",
  failed: "検索エラー",

  /** Over a ranked list. */
  results: (query: string, n: number) => `「${query}」の想起結果: ${n}件`,
  resultsRunning: (query: string) => `「${query}」の想起結果を検索中…`,
  clear: "検索をクリア",

  /** What a ranking lacks. */
  timedOut: (agents: { searched: number; readable: number }) =>
    `タイムアウトのため、エージェント${agents.readable}件のうち${agents.searched}件のみを検索しました。`,
  noModel:
    "埋め込みモデルを使用せずに検索された結果が含まれています。意味が近く表現が異なる内容は見つからない場合があります。",
  undrawn: (n: number) =>
    `グラフビューの対象は最新の記憶のみのため、検索結果のうち${n}件は表示されていません。`,
};
