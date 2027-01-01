// What the screens say of the remote servers, in Japanese: of the side list, of adding one, of
// its screen and of choosing one for an AI app.
import type { Remote, RemoteError } from "../../remotes/api";
import type { Note, Op, Standing } from "../../remotes/standing";

type Why = Extract<RemoteError, { kind: "bad_address" }>["why"];

export const remotes = {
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
  } satisfies Record<Standing, string>,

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
    registerAgain: "再登録してログイン",
    registerAgainHint:
      "前回のブラウザでのログインが完了していません。ログイン先の画面にエラーが表示された場合のみ、「再登録してログイン」を選択してください。",
    byToken: "ログイン",
    state: "状態",
    waiting: "ログイン完了待ち",
    waitingHint: "5分以内にブラウザでログインを完了してください。",
    checking: "ログイン情報の確認中",
    cancel: "キャンセル",
  },

  server: {
    /** Between how it stands and when that was looked at, which stays on one line. */
    comma: "、",
    /** Of names, or of what is said of one thing. */
    list: (of: string[]) => of.join("、"),
    /** Of whole sentences. */
    sentences: (of: string[]) => of.join(""),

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
    } satisfies Record<NonNullable<Remote["kept"]>, string>,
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
    } satisfies Record<Remote["api"], string>,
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
    } satisfies Record<Note["of"], string>,
    /** After the note of a server whose memories cannot be shown, where it is so. */
    forApps: "AIアプリの接続先としては引き続き使用できます。",

    ops: {
      open: "記憶を表示",
      check: "接続を再確認",
      sign_in: "再ログイン",
      sign_out: "ログアウト",
      remove: "登録を削除",
    } satisfies Record<Op, string>,
    doing: {
      check: "確認中",
      sign_in: "確認中",
      sign_out: "ログアウト中",
      remove: "登録を削除中",
    } satisfies Record<Exclude<Op, "open">, string>,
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
    /** One that is registered, and that this version of the app cannot read. */
    unread: "表示できないサーバー",
    needsNewer:
      "接続先のサーバーを表示するにはCPersona+のアップデートが必要です",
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

  /** What happened, and what to do then: by the kind of the error. */
  errors: {
    bad_address: {
      empty: "アドレスを入力してください。",
      spaces: "アドレスに空白や改行が含まれています。",
      not_https: "アドレスはhttps://で始めてください。",
      user: "アドレスにユーザー名またはパスワードが含まれています。削除してください。",
      query: "アドレスに「?」以降の部分が含まれています。削除してください。",
      fragment: "アドレスに「#」以降の部分が含まれています。削除してください。",
      unreadable: "アドレスの形式が正しくありません。",
    } satisfies Record<Why, string>,
    duplicate: "このサーバーは登録済みです。",
    unknown_remote:
      "このサーバーの登録は削除されています。使用するには再度追加してください。",
    not_cpersona:
      "応答したサーバーはCPersonaではありません。アドレスを確認してください。",
    sends_on:
      "このサーバーは別のアドレスへ転送します。転送のないアドレスをサーバーの管理者に確認してください。",
    server_fails: (status: number) =>
      `サーバーでエラーが発生しました(HTTP ${status})。時間をおいて再試行してください。`,
    offline:
      "サーバーまたはログイン先に接続できません。ネットワークとアドレスを確認してください。",
    untrusted:
      "サーバーの証明書を検証できませんでした。サーバーの管理者に確認してください。",
    bad_token:
      "アクセストークンが未入力か、使用できない文字を含みます。再入力してください。",
    token_refused:
      "サーバーにログインを拒否されました。アクセストークンかアカウントの権限を確認してください。",
    no_oauth:
      "このサーバーはブラウザでのログインに非対応です。アクセストークンでログインしてください。",
    bad_sign_in_server:
      "サーバーのログイン先の情報に問題があります。サーバーの管理者に確認してください。",
    client_id_needed: "このログイン先にはクライアントIDが必要です。",
    sign_in_refused: {
      byUser: "ブラウザでログインが許可されなかったため中断しました。",
      /** `error` is OAuth's word for why. */
      byServer: (error: string) =>
        `ログイン先がログインを拒否しました(${error})。ログイン先の管理者に確認してください。`,
    },
    timed_out:
      "5分以内にログインが完了しませんでした。再度ログインしてください。",
    cancelled: "ログインが中断されました。再度ログインしてください。",
    no_browser:
      "ブラウザを起動できませんでした。OSの既定のブラウザを確認してください。",
    auth_expired: "ログインの期限が切れました。再ログインしてください。",
    keychain_unavailable:
      "OSの資格情報ストアを使用できません。ロックを解除してから再試行してください。",
    list_unusable:
      "サーバーの一覧ファイル(~/.cpersona/remotes.json)を使用できません。アクセス権と内容を確認してください。",
  },
};
