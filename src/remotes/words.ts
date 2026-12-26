// Every Japanese text of the remote servers: of the side list, of adding one, of its screen
// and of choosing one for an AI app. The tests refer to them by name, so that a text can be
// reworded here alone.
import { never } from "../never";
import type { RemoteError } from "./api";

export const WORDS = {
  side: {
    apps: "AIアプリ",
    servers: "リモートサーバー",
    serversLost: "リモートサーバー(読み込みに失敗)",
    add: "リモートを追加",
  },

  /** How a server stands, in a word: in the side list and first on its screen. */
  standing: {
    good: "ログイン済み",
    session: "ログイン済み(終了まで)",
    not_open: "記憶の表示は無効",
    legacy: "記憶の表示に非対応",
    per_subject: "記憶の表示に非対応",
    expired: "ログインの期限切れ",
    signed_out: "ログアウト済み",
    unknown: "ログイン状態不明",
  },

  add: {
    title: "リモートサーバーの追加",
    lead: "記憶の表示とAIアプリの接続先に使用するリモートサーバーを登録します。",
    address: "サーバーのアドレス",
    addressHint:
      "https://で始まるアドレスを入力してください。末尾の/mcpは省略できます。",
    look: "接続を確認",
    looking: "確認中",
    otherAddress: "アドレスを変更",
    label: "表示名(任意)",
    openExisting: "サーバーを開く",
  },

  /** The setup's first step. */
  setup: {
    remote: "リモートのCPersonaに接続",
  },
  signIn: {
    title: "リモートサーバーへの再ログイン",
    host: "ホスト名",
    hostInScript: "元の文字での表記",
    issuer: "ログイン先",
    method: "ログイン方法",
    browser: "ブラウザ",
    token: "アクセストークン",
    tokenHint: "入力したアクセストークンは再表示されません。",
    noBrowser:
      "このサーバーはブラウザでのログインに非対応のため、アクセストークンのみ使用できます。",
    clientId: "クライアントID",
    clientIdHint: "クライアントIDはログイン先の管理者から入手してください。",
    byBrowser: "ブラウザでログイン",
    byToken: "ログイン",
    state: "状態",
    waiting: "ログイン完了待ち",
    waitingHint: "5分以内にブラウザでログインを完了してください。",
    checking: "ログイン情報の確認中",
    cancel: "キャンセル",
  },

  server: {
    lost: "リモートサーバーの一覧の読み込みに失敗しました",
    loading: "リモートサーバーを読み込み中…",

    state: "状態",
    checkedAt: (at: string) => `最終確認: ${at}`,
    auth: "認証方式",
    byBrowser: "ブラウザ(OAuth)",
    byToken: "アクセストークン",
    kept: {
      keychain: "OSの資格情報ストア",
      session: "アプリ内(終了まで)",
    },
    issuer: "ログイン先",
    clientId: "クライアントID",
    version: "CPersonaバージョン",
    noVersion: "取得できません",
    reads: "記憶の表示",
    canRead: {
      v1: "対応",
      not_open: "サーバー設定で無効",
      legacy: "非対応(CPersona 2.7以降が必要)",
      per_subject: "非対応(ユーザー別記録)",
    },
    mcp: "MCP接続先アドレス",
    copy: "コピー",
    copied: "コピー済み",
    copyFailed: "コピーに失敗しました",
    apps: "使用中のAIアプリ",
    noApps: "なし",

    /** What a standing means, and what helps. */
    notes: {
      expired:
        "ログインの期限が切れました。再ログインすると記憶の表示とAIアプリの接続が再開します。",
      signed_out:
        "ログアウト済みです。再ログインすると記憶の表示とAIアプリの接続が再開します。",
      unknown:
        "OSの資格情報ストアを読み取れません。ロックを解除してから接続を確認してください。",
      not_open:
        "サーバー設定で記憶の表示が無効です。「CPERSONA_DASHBOARD_REMOTE」を有効にしてください。",
      legacy: "サーバーのCPersonaが古いため、CPersona+で記憶を表示できません。",
      per_subject:
        "ユーザーごとに記録を分けて保存するサーバーのため、記憶を表示できません。",
      session:
        "OSの資格情報ストアを使用できないため、終了時にログアウトします。AIアプリの接続先には使用できません。",
    },
    /** After the note of a server whose memories cannot be shown, where it is so. */
    forApps: "AIアプリの接続先としては引き続き使用できます。",

    ops: {
      open: "記憶を表示",
      check: "接続を再確認",
      sign_in: "再ログイン",
      sign_out: "ログアウト",
      remove: "登録を削除",
    },
    doing: {
      check: "確認中",
      sign_in: "確認中",
      sign_out: "ログアウト中",
      remove: "登録を削除中",
    },
    checked: "再確認完了",
    signedIn: "ログイン完了",
    removeAsks: (apps: string) =>
      `${apps}がこのサーバーを使用中です。登録を削除しますか?`,
    removeMeans:
      "別の接続先へ切り替えるまで、これらのAIアプリで記憶を使用できません。サーバーの記憶は削除されません。",
    removeAgree: "削除する",
  },

  /** In the rows of the AI apps. */
  apps: {
    lead: "AIアプリごとに接続先を選択できます。",
    here: "このPC",
    gone: "削除済みのサーバー",
    /** Two servers of one name. */
    apart: (label: string, address: string) => `${label}(${address})`,
    choose: (app: string) => `${app}の接続先`,
    now: (name: string) => `現在の接続先は「${name}」です`,
    move: "切り替え",
    moveAgree: "切り替える",
    moves: (from: string, to: string) =>
      `接続先を「${from}」から「${to}」へ切り替えます。保存済みの記憶は移動も削除もされません。`,
    drops:
      "追加の設定は引き継がれません。設定ファイルのバックアップにのみ残ります。",
    endsUndo: "切り替え後は「元に戻す」を使用できません。",
    restart: (app: string) => `${app}の再起動後に有効になります。`,
    openServer: "サーバーを開く",
    reasons: {
      unknown_remote:
        "選択したサーバーの登録が削除されたため、設定は変更されませんでした",
      no_relay:
        "インストールしたCPersonaは古く、リモートサーバーへの接続に非対応です",
      sign_in: "サーバーにログインしていないため、記憶を使用できません",
      session_only:
        "ログイン情報をOSの資格情報ストアに保存できず、AIアプリで使用できません",
      gone: "接続先のサーバーの登録が削除されたため、記憶を使用できません",
      switch_first:
        "別のCPersonaを使用中のため、先に接続先を「このPC」にして切り替えてください",
    },
  },

  details: "詳細",
};

/** What happened, and what to do then. */
export function errorText(e: RemoteError): string {
  switch (e.kind) {
    case "bad_address":
      switch (e.why) {
        case "empty":
          return "アドレスを入力してください。";
        case "spaces":
          return "アドレスに空白や改行が含まれています。";
        case "not_https":
          return "アドレスはhttps://で始めてください。";
        case "user":
          return "アドレスにユーザー名またはパスワードが含まれています。削除してください。";
        case "query":
          return "アドレスに「?」以降の部分が含まれています。削除してください。";
        case "fragment":
          return "アドレスに「#」以降の部分が含まれています。削除してください。";
        case "unreadable":
          return "アドレスの形式が正しくありません。";
        default:
          return never(e.why);
      }
    case "duplicate":
      return "このサーバーは登録済みです。";
    case "unknown_remote":
      return "このサーバーの登録は削除されています。使用するには再度追加してください。";
    case "not_cpersona":
      return "応答したサーバーはCPersonaではありません。アドレスを確認してください。";
    case "sends_on":
      return "このサーバーは別のアドレスへ転送します。転送のないアドレスをサーバーの管理者に確認してください。";
    case "server_fails":
      return `サーバーでエラーが発生しました(HTTP ${e.status})。時間をおいて再試行してください。`;
    case "offline":
      return "サーバーまたはログイン先に接続できません。ネットワークとアドレスを確認してください。";
    case "untrusted":
      return "サーバーの証明書を検証できませんでした。サーバーの管理者に確認してください。";
    case "bad_token":
      return "アクセストークンが未入力か、使用できない文字を含みます。再入力してください。";
    case "token_refused":
      return "サーバーにログインを拒否されました。アクセストークンかアカウントの権限を確認してください。";
    case "no_oauth":
      return "このサーバーはブラウザでのログインに非対応です。アクセストークンでログインしてください。";
    case "bad_sign_in_server":
      return "サーバーのログイン先の情報に問題があります。サーバーの管理者に確認してください。";
    case "client_id_needed":
      return "このログイン先にはクライアントIDが必要です。";
    case "sign_in_refused":
      return e.error === "access_denied"
        ? "ブラウザでログインが許可されなかったため中断しました。"
        : `ログイン先がログインを拒否しました(${e.error})。ログイン先の管理者に確認してください。`;
    case "timed_out":
      return "5分以内にログインが完了しませんでした。再度ログインしてください。";
    case "cancelled":
      return "ログインが中断されました。再度ログインしてください。";
    case "no_browser":
      return "ブラウザを起動できませんでした。OSの既定のブラウザを確認してください。";
    case "auth_expired":
      return "ログインの期限が切れました。再ログインしてください。";
    case "keychain_unavailable":
      return "OSの資格情報ストアを使用できません。ロックを解除してから再試行してください。";
    case "list_unusable":
      return "サーバーの一覧ファイル(~/.cpersona/remotes.json)を使用できません。アクセス権と内容を確認してください。";
    default:
      return never(e);
  }
}

/** The app's own English words for a report, where there are any. */
export const errorDetails = (e: RemoteError): string | null =>
  "message" in e && e.message ? e.message : null;
