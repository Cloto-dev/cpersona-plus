// What the screens say of this part, in Japanese. The graph writes most of these into its
// markup as they are, and some into attributes, so there is no `<` or `&` in them, and no
// quote in the names of its buttons.
import { fmt } from "../../format";
import type { GraphLink } from "../../graph/data";

/** What a line of the graph stands for. */
const layer: Record<GraphLink["kind"], string> = {
  declared: "宣言された関係",
  similar: "内容の類似(自動)",
  structure: "エージェントごとのグループ",
};

export const graph = {
  loading: "グラフ用の記憶を読み込み中…",
  nothing: "グラフに表示できる記憶はありません",

  scale: "縮尺",
  agents: "エージェント",
  /** What the mouse does, one thing each. */
  hints: [
    "背景をドラッグで移動",
    "ホイールで拡大縮小",
    "点をクリックで内容を表示",
    "選択した点をドラッグで移動",
  ],

  /** The label of an applied search. */
  search: {
    results: (query: string, n: number) => `「${query}」の想起結果: ${n}件`,
    clear: "検索をクリア",
  },

  /** The panel of what is drawn. */
  display: {
    title: "表示",
    lead: "点は記憶(エージェントごとに配置)、線は内容が類似する記憶のつながりです。",
    shown: (shown: number, total: number, pick?: "recall") =>
      shown < total
        ? pick === "recall"
          ? `${fmt(total)}件中${fmt(shown)}件を表示(よく想起される記憶を優先)`
          : `${fmt(total)}件中${fmt(shown)}件を表示(新しい記憶から)`
        : `${fmt(total)}件の記憶`,
    /** At most `n` at once, of the newest `given`. `prio`: the most recalled first. */
    limited: (total: number, given: number, n: number, prio: boolean) =>
      given < total
        ? `${fmt(total)}件中、最新${fmt(given)}件から${prio ? "よく想起される" : ""}${fmt(n)}件まで表示(拡大で追加表示)`
        : `${fmt(total)}件中、${prio ? "よく想起される記憶" : "新しい記憶"}から${fmt(n)}件まで表示(拡大で残りも表示)`,
    layer,
    lines: (n: number) => `${n}本`,
    similarNote:
      "「内容の類似」の線は保存された埋め込みから計算されており、エージェントが宣言した関係ではありません。",
    colourByAgent: "エージェントで色分け",
  },

  /** The card of a memory. */
  memory: {
    reading: "記憶の本文を読み込み中…",
    unread: "記憶の本文を読み込めませんでした。",
    recalled: (n: number) => `想起${n}回`,
    /** `max` is the similarity of the most similar one. */
    similar: (n: number, max: number) =>
      n > 0
        ? `類似する記憶: ${n}件 · 最大${max.toFixed(2)}`
        : `類似する記憶: ${n}件`,
    open: "詳細を開く",
    centre: "この記憶を中心にする",
  },

  /** The card of an agent. */
  agent: {
    changeIcon: "アイコンを変更",
    changeInProfile: "プロフィールでアイコンを変更",
  },

  /** The window an agent's icon is chosen in. */
  icon: {
    close: "閉じる",
    lead: "模様を選択するか、画像を指定します。",
  },
};
