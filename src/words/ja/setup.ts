// What the screens say of this part, in Japanese.
import type { RowId, StoreChoice } from "../../setup/machine";

const now: Record<RowId, string> = {
  python: "Pythonを準備中",
  cpersona: "CPersonaをインストール中",
  model: "埋め込みモデルをダウンロード中",
  check: "ダウンロードしたモデルを検証中",
  apps: "AIアプリの設定にCPersonaを追加中",
  service: "サービスを起動中",
};

const stores: Record<StoreChoice, string> = {
  existing: "既存の記録先を使用",
  new: "新規作成",
};

export const setup = {
  name: "セットアップ",
  update: "アップデート",
  step: (n: number) => `ステップ${n}/4`,
  changeable: "AIアプリの接続はセットアップ後も変更できます。",
  asking: "確認中…",
  /** What is said of one AI app. */
  ofApp: (app: string, text: string) => `${app}: ${text}`,

  store: {
    title: "記録先",
    choose: "記録先の選択",
    lead: "記憶の保存先はこのPC内のファイルです",
    lost: "記録先の情報を読み込めませんでした",
    unkept: "記録先の選択の保存に失敗しました",
    options: stores,
    empty: "空の記録先を作成します",
    made: "前回のセットアップで作成済みの記録先です",
    lastUsed: (day: string) => `最終使用日は${day}です`,
    notShared: (apps: string[]) =>
      `別の記録先を使用中のAIアプリ${apps.length ? `(${apps.join("、")})` : ""}とは記憶を共有しません`,
  },

  model: {
    title: "埋め込みモデル",
    lead: "検索語と表現が異なる記憶の検索に使用するモデルです",
    ready: "埋め込みモデルはダウンロード済みです",
    later:
      "サイズとダウンロード元はインストール後に表示し、許可するまでダウンロードしません",
    /** Why the setup gets no model. */
    setElsewhere:
      "検索の設定が別のAIアプリで指定済みのため、ダウンロードは不要です",
    words: "使用するCPersonaが非対応のため、検索はキーワード検索のみです",
    wordsInNew:
      "使用するCPersonaが非対応のため、新規の記録先の検索はキーワード検索のみです",
    facts: {
      model: "モデル",
      size: "サイズ",
      from: "ダウンロード元",
      dir: "保存先",
    },
    size: (mb: number) => `約${mb}MB`,
    host: (host: string) => `${host}(ダウンロード後にSHA-256で検証)`,
    /** What the user is asked to agree to. */
    downloads: (host: string, mb: number) =>
      `${host}から約${mb}MBをダウンロードします。`,
    downloadsModel: "埋め込みモデルをダウンロードします。",
    savedTo: (what: string, dir: string) => `${what}保存先は${dir}です。`,
  },

  apps: {
    title: "AIアプリとの接続",
    choose: "AIアプリを選択",
    lead: "接続するAIアプリを選択します",
    lost: "AIアプリの設定を読み込めませんでした",
    /** What connecting adds and removes. */
    addsLine: "MCPの設定を1行追加します",
    addsBoth: "MCPの設定1行とプラグインをインストールします",
    replaces:
      "別の配布元のCPersonaプラグインを削除し、CPersona+のプラグインをインストールします",
    pluginAlone:
      "MCPの設定はなく、CPersona+のプラグインのみインストール済みです",
    hasLine: "MCPの設定を1行追加済みです",
    hasBoth: "MCPの設定1行とプラグインをインストール済みです",
    /** What is left to do in one that was connected. */
    approve: (app: string) => `${app}で/hooksを開き、フックを承認してください`,
    noPlugin: "プラグインのインストールに失敗しました",
    /** Why one could not be connected, or cannot be. */
    reasons: {
      missing: "このPCでは検出されませんでした",
      unsupported:
        "AIアプリが読み込む設定ファイルを特定できないため接続できません",
      not_opened:
        "インストール後にAIアプリを一度も起動していないため接続できません",
      unreadable: "AIアプリの設定ファイルの読み取りに失敗しました",
      other_install: "CPersona+以外でインストールしたCPersonaを使用中です",
      store_settings:
        "同じ記録先の設定が異なるため、手順1で別の記録先を選択してください",
      store_settings_last:
        "記録先の前回の設定と異なるため、手順1で別の記録先を選択してください",
      newer: "使用中のCPersonaのバージョンが新しいため接続できません",
      no_command: "AIアプリのコマンドが見つからないため設定を変更していません",
      no_copy: "バックアップの作成に失敗したため設定を変更していません",
      failed: "設定の変更に失敗しました",
    },
  },

  install: {
    title: "インストール",
    parts: "Python・CPersona",
    partsAndModel: "Python・CPersona・モデル",
  },

  run: {
    /** The rows of the table that no other part names. */
    rows: {
      model: "埋め込みモデル(bge-m3 int8)",
      check: "検証(SHA-256)",
      service: "サービスの起動",
    },
    status: {
      waiting: "未実行",
      asks: "許可待ち",
      working: "処理中",
      verifying: "検証中",
      done: "完了",
      matches: "一致",
      failed: "失敗",
      /** What the setup gets none of. */
      leftOut: "対象外",
      notSupported: "非対応",
      notDownloaded: "未ダウンロード",
      notStarted: "未起動",
    },
    packages: (done: number, total: number | null) =>
      `パッケージ${done}/${total}`,
    /** Under a row that the run went on without. */
    notes: {
      declined: "検索はキーワード検索のみで、設定画面からダウンロードできます",
      noApps: "このCPersona+にはAIアプリ接続機能がありません",
      held: "サービスは停止中で、プロセス画面で起動できます",
      startsOnceConnected: "AIアプリの接続後、記憶の使用時に自動で起動します",
      startsOnUse: "次に記憶を使用する時に自動で起動します",
    },
    /** Why something could not be done. */
    reasons: {
      installer_missing:
        "インストール用プログラム(uv)が見つからないため、インストールできません",
      busy: "別のセットアップが実行中のため開始できません",
      network: "ネットワークの問題によりダウンロードできませんでした",
      hash_mismatch: "ダウンロードしたファイルが破損しています",
      disk_full: "ディスクの空き容量が不足しています",
      permission: "ファイルまたはフォルダーへのアクセスが許可されていません",
      does_not_start: "インストールしたCPersonaの起動に失敗しました",
      newer_installed: "より新しいCPersonaがインストール済みのため中止しました",
    },
    unknownReason: "処理が完了しませんでした",
    /** What goes on now, by the row. */
    now,
    allDone: "セットアップが完了しました",
    stopped: "セットアップに失敗しました",
    asks: "埋め込みモデルのダウンロード許可待ち",
    /** The step's heading, and the line under it. */
    updated: "アップデート完了",
    updatedLead:
      "CPersona+で接続したAIアプリを再起動すると、新しいバージョンのCPersonaが使用されます",
    updateFailed: "アップデート失敗",
    updating: "アップデート中",
    done: "セットアップ完了",
    connectLead:
      "左メニューの「接続」でAIアプリを接続後にCPersonaを使用できます",
    restartLead: "接続したAIアプリの再起動後にCPersonaを使用できます",
    failed: "セットアップ失敗",
    going: "セットアップ中",
    goingLead: "完了まで数分かかりますが、画面を閉じても継続します",
    laterLead: "この画面を閉じても、次回CPersona+を開いたときに再開できます",
  },

  buttons: {
    back: "戻る",
    next: "次へ",
    downloadNext: "ダウンロードして次へ",
    connectNext: "接続して次へ",
    done: "完了",
    open: "管理画面を開く",
    later: "後でセットアップ",
    skip: "ダウンロードせずに続行",
    download: "ダウンロード",
    retry: "再試行",
  },
};
