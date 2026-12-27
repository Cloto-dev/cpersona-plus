// What the screens say of looking at the memories of a CPersona on another computer, in
// Japanese, but what the connections screen says of registering one.
import type { Remote } from "../../remotes/api";

export const viewing = {
  /** The frame at the top of the memory screens' side list. */
  thisComputer: "このPC",
  servers: "リモートサーバー",
  storeHere: "このPCの記録先",
  /** The name of a server while the list of them is not known. */
  server: "リモートサーバー",
  choose: "表示する記録先",
  manage: "管理",

  /** The band over the main pane while a server's memories are shown. */
  band: "リモートサーバーの記憶を表示中(読み取り専用)",
  back: "このPCに戻る",

  /** The empty overview of a server without memories. */
  empty:
    "このサーバーの記憶は0件です。接続したAIアプリの会話で決定事項や理由が保存されます。",

  toServer: "「接続」を開く",
  recheck: "再読み込み",
  rechecking: "サーバーを確認中…",
  recheckFailed: "再読み込みに失敗しました。",

  /** The store's state, where one of its two reads failed. */
  noAnswer: "サーバーから応答がありません",

  /** The process screen. */
  shownServer: "表示中のリモートサーバー",
  tag: "リモート",
  tagMeans: "別のコンピューター上で動くCPersonaです",
  asking: "確認中…",
  connected: "接続済み",
  /** Its embeddings, where what is said of a store here would not hold. */
  noEmbeddings: "埋め込みモデルを使用できず、キーワード検索のみ使用できます",
  startingEmbeddings: "埋め込みモデルの準備中です",

  /** The settings' list of what the app communicates with. */
  network: "リモートサーバー",
  networkMeans:
    "「接続」画面で登録した場合のみ、そのサーバーとログイン先と通信します",

  /** How a server stands in the list to choose from, which has little room. */
  option: (label: string, standing: string) => `${label}(${standing})`,
  hidden: "表示不可",
  standing: {
    yes: "ログイン済み",
    expired: "期限切れ",
    signed_out: "未ログイン",
    keychain_unavailable: "ログイン不可",
  } satisfies Record<Remote["signed_in"], string>,

  /** Why a server's memories are not shown: the heading of the screen in their place, what it
   *  says under it, and the line of the process screen's row. */
  whyNot: {
    auth_expired: {
      title: "再ログインが必要です",
      text: "ログインの期限が切れたため記憶を表示できません。",
      line: "再ログインが必要です",
    },
    not_open: {
      title: "このサーバーの記憶を表示できません",
      text: (version: string) =>
        `サーバーのCPersona(バージョン${version})で記憶の読み取りが無効ですが、AIアプリからは使用できます。設定「CPERSONA_DASHBOARD_REMOTE」を有効にしてください。`,
      line: "サーバーで記憶の読み取りが無効になっています",
    },
    legacy_server: {
      title: "このサーバーの記憶を表示できません",
      text: "サーバーのCPersonaが古く、CPersona+での表示に非対応です。AIアプリからは使用できます。",
      line: "CPersonaのバージョンが古いため表示できません",
    },
    per_subject: {
      title: "このサーバーの記憶を表示できません",
      text: "記録をユーザーごとに分けて保存するサーバーはCPersona+で表示できません。AIアプリからは使用できます。",
      line: "記録がユーザー別のため表示できません",
    },
    unreachable: {
      title: "サーバーに接続できません",
      text: "サーバーが停止しているか、ネットワークに接続されていない可能性があります。",
      line: "サーバーに接続できません",
    },
    untrusted: {
      title: "サーバーの証明書の検証に失敗しました",
      text: "安全な接続を確認できないため未接続です。サーバーの管理者に確認してください。",
      line: "サーバーの証明書の検証に失敗しました",
    },
    unknown_remote: {
      title: "サーバーが登録されていません",
      text: "登録が削除されたか、登録の一覧を読み取れない可能性があります。",
      line: "サーバーが登録されていません",
    },
    /** A later version of the app registered it in a way this one cannot read. */
    unread_remote: {
      title: "このサーバーを表示できません",
      text: "新しいバージョンのCPersona+で登録されたサーバーです。表示するにはCPersona+をアップデートしてください。",
      line: "表示するにはCPersona+のアップデートが必要です",
    },
    keychain_unavailable: {
      title: "ログイン情報を取得できません",
      text: "OSの資格情報ストアを使用できないためログインできません。",
      line: "OSの資格情報ストアを使用できないためログインできません",
    },
    /** It knows who asks, and lets them read nothing. */
    forbidden: {
      title: "記憶を表示する権限がありません",
      text: "サーバーの管理者が、このアプリに記憶の読み取りを許可する必要があります。",
      line: "記憶を表示する権限がありません",
    },
    other: {
      title: "データの読み込みに失敗しました",
      text: "サーバーでエラーが発生しました。",
      line: "サーバーでエラーが発生しました",
    },
  },
};
