// What the entity screen says, in Japanese.
import { fmt } from "../../format";

export const entities = {
  loading: "エンティティを読み込み中…",
  lead: "エージェントが宣言した名前(人・プロジェクト・場所など)です。言及の多い順に並びます。",

  /** No agent has declared a name. */
  empty: {
    title: "エンティティなし",
    what: "エンティティは、エージェントが宣言する人・プロジェクト・場所などの名前です。同じ対象に関する記憶の関連付けに使用されます。",
    how: "接続したAIアプリで次のように指示すると、エンティティを追加できます。",
    example: "「CarolineとMelanieは友達だと記憶してください」",
  },

  search: "名前と別名を検索",
  /** Inside the search field, which has little room. */
  count: (n: number) => `${fmt(n)}件`,
  matched: (n: number, all: number) => `${fmt(n)}/${fmt(all)}件`,
  list: "エンティティの一覧",
  aliasesOf: "別名: ",
  mentions: (n: number) => `言及${fmt(n)}件`,
  relations: (n: number) => `関係${fmt(n)}件`,
  noMatch: "一致するエンティティはありません",
  shorter: "検索語を短くしてください。",

  card: {
    title: "選択したエンティティ",
    none: "選択中のエンティティはありません",
    copy: "名前をコピー",
    copied: "コピー済み",
    copiedName: (name: string) => `${name}をコピーしました`,
    notInResults: "検索結果に含まれていません。",
    aliases: "別名",
    agent: "エージェント(宣言元)",
    declared: "宣言日時",
    /** The two lists it can show, each named before its number. */
    shows: "表示内容",
    tabs: { mentions: "言及している記録", relations: "関係" },
    noMentions:
      "このエンティティに言及していると宣言された記憶・エピソードはありません。",
    noRelations: "宣言された関係はありません。",
    /** The relation `said`, whose press shows where the entity `other` is. */
    follow: (said: string, other: string) =>
      `${said}。一覧で${other}の位置を表示`,
  },
};
