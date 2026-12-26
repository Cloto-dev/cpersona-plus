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
    not_open: "記憶の表示が無効",
    legacy: "記憶の表示に非対応",
    per_subject: "記憶の表示に非対応",
    expired: "再ログインが必要",
    signed_out: "ログアウト済み",
    unknown: "ログイン情報を確認できません",
  },

  add: {
    title: "リモートサーバーを追加",
    lead: "別のPCやサーバーで動作するCPersonaを登録すると、記憶の表示とAIアプリの接続先に使用できます。",
    address: "サーバーのアドレス",
    addressHint:
      "https://で始まるアドレスを入力してください。末尾の/mcpは省略できます。",
    look: "確認",
    looking: "サーバーを確認中…",
    otherAddress: "アドレスを変更",
    label: "表示名(任意)",
    openExisting: "登録済みのサーバーを開く",
  },

  /** The setup's first step. */
  setup: {
    remote: "リモートのCPersonaに接続",
  },
  signIn: {
    title: "再ログイン",
    host: "接続先",
    hostInScript: "接続先(元の表記)",
    issuer: "ログイン先",
    method: "ログイン方法",
    browser: "ブラウザ",
    token: "アクセストークン",
    tokenHint: "入力したアクセストークンは、ログイン後に再表示されません。",
    noBrowser:
      "このサーバーで使用できるログイン方法は、アクセストークンのみです。",
    clientId: "クライアントID",
    clientIdHint: "ログイン先の管理者が発行したIDを入力してください。",
    byBrowser: "ブラウザでログイン",
    byToken: "ログイン",
    state: "状態",
    waiting: "ブラウザでのログインを待機中…",
    waitingHint: "開いたブラウザで、5分以内にログインを完了してください。",
    checking: "ログイン情報を確認中…",
    cancel: "キャンセル",
  },

  server: {
    lost: "リモートサーバーの一覧の読み込みに失敗しました",
    loading: "リモートサーバーを読み込み中…",

    state: "状態",
    checkedAt: (at: string) => `最終確認: ${at}`,
    auth: "認証方式",
    byBrowser: "ブラウザでのログイン(OAuth)",
    byToken: "アクセストークン",
    kept: {
      keychain: "OSの資格情報ストアに保存",
      session: "アプリの終了まで保持",
    },
    issuer: "ログイン先",
    clientId: "クライアントID",
    version: "サーバーのバージョン",
    noVersion: "取得できません",
    reads: "記憶の表示",
    canRead: {
      v1: "対応",
      not_open: "無効(サーバーの設定が必要)",
      legacy: "非対応(CPersona 2.7以降が必要)",
      per_subject: "非対応(ユーザーごとに記録を分離するサーバー)",
    },
    mcp: "MCPのアドレス",
    copy: "コピー",
    copied: "コピー済み",
    copyFailed: "コピーに失敗しました",
    apps: "使用中のAIアプリ",
    noApps: "なし",

    /** What a standing means, and what helps. */
    notes: {
      expired:
        "ログインが無効になりました。再ログインすると、記憶の表示とAIアプリからの接続を再開できます。",
      signed_out:
        "ログアウト済みです。再ログインすると、記憶の表示とAIアプリからの接続を再開できます。",
      unknown:
        "OSの資格情報ストアを読み取れません。ロックを解除してから、接続を確認してください。",
      not_open:
        "サーバーで記憶の読み取りが無効のため、CPersona+では記憶を表示できません。表示するには、サーバーの設定「CPERSONA_DASHBOARD_REMOTE」を有効にする必要があります。",
      legacy:
        "サーバーのCPersonaのバージョンが古いため、CPersona+では記憶を表示できません。",
      per_subject:
        "ユーザーごとに記録を分離するサーバーのため、CPersona+では記憶を表示できません。",
      session:
        "OSの資格情報ストアを使用できないため、CPersona+を終了するとログアウトします。AIアプリの接続先には使用できません。",
    },
    /** After the note of a server whose memories cannot be shown, where it is so. */
    forApps: "AIアプリの接続先には使用できます。",

    ops: {
      open: "記憶を開く",
      check: "接続を確認",
      sign_in: "再ログイン",
      sign_out: "ログアウト",
      remove: "登録を削除",
    },
    doing: {
      check: "サーバーを確認中…",
      sign_in: "サーバーを確認中…",
      sign_out: "ログアウト中…",
      remove: "登録を削除中…",
    },
    checked: "接続を確認しました",
    signedIn: "ログインしました",
    removeAsks: (apps: string) =>
      `${apps}がこのサーバーを使用中です。登録を削除しますか?`,
    removeMeans:
      "削除すると、別の接続先に切り替えるまで、これらのAIアプリで記憶を使用できません。サーバーに保存済みの記憶は削除されません。",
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
      `接続先を「${from}」から「${to}」に切り替えます。保存済みの記憶は移動も削除もされません。`,
    drops:
      "現在の設定にある追加の設定は引き継がれず、設定ファイルのバックアップにのみ残ります。",
    endsUndo: "切り替え後は「元に戻す」を使用できません。",
    restart: (app: string) => `${app}の再起動後に有効になります。`,
    openServer: "サーバーを開く",
    reasons: {
      unknown_remote:
        "選択したサーバーの登録が削除済みのため設定を変更していません",
      no_relay:
        "インストールしたCPersonaのバージョンが古く、リモートサーバーへの接続に対応していません",
      sign_in: "サーバーにログインしていないため、記憶を使用できません",
      session_only:
        "サーバーのログイン情報をOSに保存できないため、AIアプリでは使用できません",
      gone: "接続先のサーバーの登録が削除済みのため、記憶を使用できません",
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
          return "サーバーのアドレスを入力してください。";
        case "spaces":
          return "アドレスに空白または改行が含まれているため、削除してください。";
        case "not_https":
          return "https://で始まるアドレスを入力してください。";
        case "user":
          return "アドレスからユーザー名とパスワードを削除してください。";
        case "query":
          return "アドレスから「?」以降を削除してください。";
        case "fragment":
          return "アドレスから「#」以降を削除してください。";
        case "unreadable":
          return "アドレスの形式が正しくないため、入力内容を確認してください。";
        default:
          return never(e.why);
      }
    case "duplicate":
      return "このサーバーは登録済みです。";
    case "unknown_remote":
      return "このサーバーの登録は削除済みのため、使用するには再度追加してください。";
    case "not_cpersona":
      return "応答したサーバーがCPersonaではないため、アドレスを確認してください。";
    case "sends_on":
      return "サーバーが別のアドレスへ転送するため、転送のないアドレスをサーバーの管理者に確認してください。";
    case "server_fails":
      return `サーバーでエラーが発生したため(HTTP ${e.status})、時間をおいて再試行してください。`;
    case "offline":
      return "サーバーまたはログイン先に接続できないため、ネットワークとアドレスを確認してください。";
    case "untrusted":
      return "サーバーの証明書を検証できないため、サーバーの管理者に確認してください。";
    case "bad_token":
      return "アクセストークンが未入力か、使用できない文字を含むため、再度入力してください。";
    case "token_refused":
      return "サーバーがログインを受け付けなかったため、アクセストークンまたはアカウントの権限を確認してください。";
    case "no_oauth":
      return "このサーバーはブラウザでのログインに非対応のため、アクセストークンでログインしてください。";
    case "bad_sign_in_server":
      return "サーバーが示すログイン先の情報に問題があるため、サーバーの管理者に確認してください。";
    case "client_id_needed":
      return "このログイン先ではクライアントIDが必要なため、入力してからログインしてください。";
    case "sign_in_refused":
      return e.error === "access_denied"
        ? "ログインが許可されなかったため、ログインするには再度操作してください。"
        : `ログイン先がログインを拒否したため(${e.error})、ログイン先の管理者に確認してください。`;
    case "timed_out":
      return "5分以内にログインが完了しなかったため、再度ログインしてください。";
    case "cancelled":
      return "ログインが中断されたため、再度ログインしてください。";
    case "no_browser":
      return "ブラウザでのログインを開始できないため、OSの既定のブラウザを確認してください。";
    case "auth_expired":
      return "ログインが無効になったため、再ログインしてください。";
    case "keychain_unavailable":
      return "OSの資格情報ストアを使用できないため、ロックを解除してから再試行してください。";
    case "list_unusable":
      return "サーバーの一覧のファイル(~/.cpersona/remotes.json)を使用できないため、アクセス権と内容を確認してください。";
    default:
      return never(e);
  }
}

/** The app's own English words for a report, where there are any. */
export const errorDetails = (e: RemoteError): string | null =>
  "message" in e && e.message ? e.message : null;
