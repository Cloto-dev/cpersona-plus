// What the screens say of this part, in Japanese.
import { fmt } from "../../format";

const size = (mb: number) => `約${fmt(mb)}MB`;
const decidedBy = (variable: string) =>
  `環境変数${variable}で指定済みのため変更できません`;

export const settings = {
  notChanged: "設定の変更に失敗しました",
  /** Why a row's switch cannot be used, as its line and as a sentence of a panel. */
  decidedBy,
  decidedByNote: (variable: string) => `${decidedBy(variable)}。`,
  /** In a row's menu: takes the store's own choice back. */
  reset: "初期設定に戻す",
  cancel: "キャンセル",
  /** What the program or the system that failed said. */
  cause: (detail: string) => `エラー内容: ${detail}`,

  language: {
    title: "表示",
    /** In English too, for who cannot read the rest. */
    name: "言語(Language)",
    system: "システムの設定",
  },

  general: {
    start: "起動",
    startLost: "起動の設定の取得に失敗しました",
    login: "ログイン時に起動",
    /** Where the app's icon is, as each system calls it. */
    menuBar: "メニューバー",
    taskTray: "タスクトレイ",
    showIn: (place: string) => `${place}に表示`,
    iconMeans: "オフの場合、ウィンドウを閉じるとCPersona+が終了します",
    noIcon: "アイコンの表示に失敗したか、非対応の環境です",
  },

  graph: {
    limit: "表示件数の上限",
    /** The same where nothing beside it says of what. */
    limitOfGraph: "グラフビューの表示件数の上限",
    /** After the field with the number. */
    unit: "件",
    often: "よく想起される記憶を優先する",
  },

  store: {
    name: "記録先",
    lost: "記録先の取得に失敗しました",
    change: "変更",
  },

  tools: {
    name: "ツールの一覧を短縮",
    lost: "ツールの一覧の状態の取得に失敗しました",
    details: "詳細",
    changed: "AIアプリの次のセッションから反映されます",
    named: "AIアプリの指示ファイルに短い一覧にないツール名があります",

    /** What the check of the AI apps' instructions found. */
    checking: "指示ファイルを確認中…",
    notChecked: "指示ファイルを確認できませんでした",
    noService: "CPersonaサービスに接続できません。",
    found: "指示ファイルに、短い一覧にないツール名と同じ語が見つかりました",
    someUnread: "一部の指示ファイルの読み取りに失敗しました",
    /** Before the names found in one app's, or that they could not be read. */
    inApp: (app: string) => `${app}: `,
    names: (tools: string[]) => tools.join("、"),
    unread: "読み取り不可",
    instead:
      "短い一覧にないツールは名前で呼び出せません。read_ops、write_ops、destructive_opsの呼び出しに変更してください。",
    projects: "プロジェクト別の指示ファイルは確認していません。",
    shorten: "短い一覧に変更",
  },

  recalls: {
    name: "想起の記録",
    /** What is kept while it is on. */
    keeps: (n: number) =>
      `オンの間、想起の質問文を新しい${fmt(n)}件まで保存します`,
    lost: "現在の設定の取得に失敗しました",
    clear: "想起の記録をすべて削除",
    clearAsks: (n: number) =>
      `質問文を含む保存済みの想起の記録${fmt(n)}件をすべて削除しますか？`,
    clearMeans: "削除後は復元できません。記憶と書き込みの履歴は対象外です",
    clearAgree: "削除",
    cleared: "想起の記録をすべて削除しました",
    notCleared: "想起の記録を削除できませんでした",
  },

  command: {
    name: "cpersonaコマンド",
    lost: "コマンドの確認に失敗しました",
    /** What is said of the one a terminal finds. */
    pathLost: "ターミナルのPATHの確認に失敗しました",
    unused: "CPersona+のコマンドは追加済みですが、ターミナルで無効です",
    notSetUp: "初回セットアップが未完了のため追加できません",
    another: "CPersona+以外でインストールしたコマンドを使用中です",
    none: "ターミナルにcpersonaコマンドがありません",

    add: "追加",
    addAgree: "追加する",
    remove: "削除",
    showSteps: "手順を表示",
    look: "再確認",
    copy: "コピー",
    copied: "コピー済み",

    /** What opens under the row. `current` is the command a terminal finds now. */
    adds: (place: string, current: string | null) =>
      `${place}に追加し、現在の${current}より優先して使用します。既存のコマンドは削除しません。`,
    uninstall:
      "既存のcpersonaをアンインストールしてから「再確認」を押してください。",
    addLine: (file: string) =>
      `次の1行を${file}に追記してから「再確認」を押してください。`,
  },

  model: {
    notSupported:
      "インストール済みのCPersonaが非対応のため、埋め込みモデルを管理できません",
    update: "アップデート",
    notSetUp: "初回セットアップが未完了のため、埋め込みモデルを管理できません",
    openSetup: "セットアップを開く",
    lost: "埋め込みモデルの状態を確認できませんでした",

    facts: {
      model: "モデル",
      check: "検証",
      size: "サイズ",
      missing: "埋め込み欠損",
      dir: "保存先",
    },
    size,

    /** The state of its files. */
    check: {
      verifying: "検証中",
      downloading: "ダウンロード中",
      sizesMatch: "サイズ一致・SHA-256未検証",
      matches: (at: string) => `SHA-256一致(${at})`,
      today: (time: string) => `今日${time}`,
      damaged: "SHA-256不一致(破損)",
      incomplete: "ファイルの欠落またはサイズ不一致",
      outdated: "使用中のCPersonaに対応しないモデル",
      cutOff: (amount: string) => `ダウンロード中断(${amount})`,
      absent: "未ダウンロード",
    },

    /** The records without an embedding. */
    missing: (memories: number, episodes: number) => {
      const all = `${fmt(memories + episodes)}件`;
      return memories + episodes
        ? `${all}(記憶${fmt(memories)}件、エピソード${fmt(episodes)}件)`
        : all;
    },
    missingLost: "件数の取得に失敗しました",
    /** Before the path of the store they are counted in. */
    store: "記録先",

    verifyingFiles: "ファイルを検証中",
    downloadingModel: "埋め込みモデルをダウンロード中",
    verifyAgain: "再検証",
    download: "ダウンロード",
    resume: "ダウンロードを再開",
    downloadAgain: "再ダウンロード",

    asks: "埋め込みモデルをダウンロードしますか？",
    /** What the user is asked to agree to. */
    means: (host: string, mb: number) =>
      `${host}からダウンロードします。サイズは${size(mb)}です。中断した場合は続きから再開できます。`,
    /** The same in CPersona's own sentence, which is in English. */
    meansAsSaid: (statement: string) =>
      `${statement} 中断した場合は続きから再開できます。`,

    /** Why a download stopped. */
    failed: {
      network:
        "ネットワークの問題で中断しましたが、ダウンロード済みの分は保存済みです",
      hash_mismatch: "ダウンロードしたファイルが破損しています(SHA-256不一致)",
      disk_full: "ディスクの空き容量が不足し、ダウンロードに失敗しました",
      permission: "保存先に書き込めず、ダウンロードに失敗しました",
      other: "ダウンロードに失敗しました",
    },
  },

  network: {
    lead: "使用状況とクラッシュ報告は送信しません",
    /** What there is communication for, and what it is. */
    install: {
      name: "CPersonaのインストール",
      means:
        "セットアップ・修復・アップデート時にPython・CPersona・CEmbeddingをダウンロードします",
    },
    model: {
      name: "埋め込みモデルのダウンロード",
      means: "許可した場合だけHugging Faceから約590MBをダウンロードします",
    },
    embeddings: {
      name: "外部の埋め込みサーバー",
      means:
        "記録先の設定で指定した場合だけ、記憶とエピソードの本文と検索語を送信します",
    },
    links: {
      name: "不具合報告・ソースコード・ダウンロードページのリンク",
      means: "リンクをブラウザで表示し、自動送信はしません",
    },
  },

  report: {
    lead: "自動では送信されず、記憶の本文とユーザー名は含まれません",
    allLost: "要約の作成に必要な情報の取得に失敗しました",
    someLost: "一部の情報の取得に失敗しました",
    notCopied: "コピーに失敗したため、⌘CまたはCtrl+Cでコピーしてください",
    copy: "要約をコピー",
    copied: "コピー済み",
    open: "報告ページを開く",

    /** The summary itself. */
    names: {
      setup: "初回セットアップ",
      services: "サービス",
      apps: "AIアプリとの接続",
      stores: "記録先",
    },
    line: (name: string, value: string) => `${name}: ${value}`,
    list: (values: string[]) => values.join("、"),
    lost: "取得失敗",
    lostOf: (name: string) => `${name} (取得失敗)`,
    none: "なし",
    setUp: "完了",
    notSetUp: "未完了",
    damaged: "要修復",
    damagedBy: (reason: string) => `要修復(${reason})`,
    /** The state of the service of the store that is the `n`th in the list. */
    service: (state: string, n: number) => `${state}(記録先${n})`,
    connected: (app: string) => `${app}接続済み`,
    waits: (app: string) => `${app}承認待ち(E-HOOK-TRUST)`,
  },

  about: {
    version: "バージョン",
    license: "ライセンス",
    source: "ソースコード",
  },
};
