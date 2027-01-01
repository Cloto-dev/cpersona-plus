// What the memory screens and the page of a record say, in Japanese.
import { fmt } from "../../format";

export const memory = {
  recalls: (n: number) => `想起回数: ${n}`,

  overview: {
    loading: "記憶の概要を読み込み中…",
    /** The first line, around the number of memories, which has a mark of its own. */
    before: "記憶",
    after: (
      _memories: number,
      episodes: number,
      agents: number,
      /** The dates of the first record and the last. */
      span: { first: string; last: string } | null,
    ) =>
      `件、エピソード${fmt(episodes)}件、エージェント${agents}件。${
        span
          ? `${span.first}から${span.last}までの記録が保存されています。`
          : ""
      }`,
    recent: "最近の記憶",
    recentOrder: "保存日時の新しい順に表示します。",
    noRecent: "最近の記憶はありません。",
    recalled: "よく想起される記憶",
    recalledOrder: "想起回数の多い順に表示します。",
    noRecalled: "想起された記憶はありません。",
    byAgent: "エージェント別",
  },

  list: {
    loading: "記憶を読み込み中…",
    /** After the number of them. */
    unit: (_n: number) => "件",
    none: "記憶はありません",
    noMatch: "一致する記憶はありません",
  },

  episodes: {
    loading: "エピソードを読み込み中…",
    count: (n: number) => `${fmt(n)}件`,
    none: "エピソードはありません",
    noMatch: "一致するエピソードはありません",
  },

  /** The overview of a store without memories. */
  empty: {
    title: "記憶なし",
    text: "AIアプリで会話すると、決定事項や理由がここに保存されます。未接続の場合は、先にAIアプリを接続してください。",
  },

  /** What is said in the place of a screen that could not be read. */
  unavailable: {
    failed: "データの読み込みに失敗しました",
    searchFailed: "検索に失敗しました",
    serviceError: "CPersonaサービスでエラーが発生しました。",
    error: "エラー内容",
    start: "起動",
    setup: "セットアップを開く",
  },

  /** Why no service answers. */
  reach: {
    /** Before the path of the store whose service it is. */
    store: "記録先 ",
    /** These follow the path. */
    starting:
      " のサービスは起動処理中です。起動後も表示されない場合は、再読み込みしてください。",
    /** `by`: what has it start, where that is known. */
    stopped: (by: "start" | "setup" | null) =>
      ` のサービスは停止中です。AIアプリでも記憶を使用できません。${
        by === "start"
          ? "起動すると記憶が表示されます。"
          : by === "setup"
            ? "CPersona+から起動するには、セットアップまたは修復が必要です。"
            : ""
      }`,
    notStarted:
      " のサービスは未起動です。AIアプリのCPersonaが2.7未満のため、自動起動には対応していません。起動すると記憶が表示されます。",
    idle: " のサービスは待機中です。AIアプリが次に記憶を使用するときに自動で起動するほか、「起動」で起動できます。",
    /** Whole sentences again. */
    noService: (needsSetup: boolean) =>
      `AIアプリのCPersonaが2.7未満のため、接続できるサービスがありません。${
        needsSetup ? "CPersona+のセットアップ後、" : ""
      }「接続」画面でCPersona+に付属するCPersonaに切り替えると、次の記憶の使用後に表示されます。`,
    remote:
      "AIアプリの接続先は未登録のリモートサーバーです。記憶を表示するにはサーバーを追加してください。",
    unset: (connector: boolean) =>
      `CPersona+のセットアップが完了していないため、記憶を表示できません。セットアップ後、AIアプリで記憶を使用してください。${
        connector
          ? "claude.aiのコネクターで使用中のCPersonaの記憶は対象外です。"
          : ""
      }`,
    damaged:
      "インストールしたCPersonaが正常に起動しません。セットアップで修復してください。",
    unknown:
      "CPersonaサービスが未起動、または応答がありません。AIアプリで記憶を使用すると自動で起動するため、起動後に再読み込みしてください。",
  },

  /** The page of one memory or one episode, and what leads to it on the graph. */
  page: {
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
    similarLoading: "記憶を読み込み中…",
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
  },
};
