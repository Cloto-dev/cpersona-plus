// What the app says of its own update, in Japanese.
import type { Reason, Work } from "../../update/commands";

/** What an update waits for, inside the two sentences below. */
const works: Record<Work, string> = {
  setup: "セットアップ",
  model: "埋め込みモデルのダウンロード",
  embeddings: "埋め込みの追加",
  settings: "AIアプリの設定変更",
  sign_in: "リモートサーバーへのログイン",
  service: "サービスの起動または停止",
  memory: "記憶の保存",
  draft: "作成中の記憶の保存",
};

const once = (waits: Work[]) =>
  waits.length === 1 && waits[0] === "draft"
    ? "作成中の記憶を保存するか入力内容を消去すると、"
    : `${waits.map((work) => works[work]).join("、")}の完了後に`;

/** Why it did not come to it, in place of the line under the app's version. */
const failed: Record<Reason, string> = {
  offline: "ネットワークの問題で、アップデートのサーバーに接続できませんでした",
  answer: "アップデートのサーバーから正しい応答がありませんでした",
  signature: "署名の検証に失敗したため、アップデートを中止しました",
  space: "ディスクの空き容量が不足し、アップデートに失敗しました",
  write: "CPersona+の保存先に書き込めず、アップデートに失敗しました",
  other: "アップデートに失敗しました",
};

export const update = {
  /** The section in the settings' side list and its title. */
  section: "アップデート",
  /** The button at the lower left of the window. */
  name: "アップデート",

  /** The first row: the switch, and the line under it. */
  auto: "アップデートを自動確認",
  autoMeans:
    "1日1回、アップデートを確認します。バージョンやOSの情報は送信されません。",

  /** The second row's buttons. The second is also what a pointer over the button at the lower
   *  left is told. */
  check: "今すぐ確認",
  to: (version: string) => `${version}にアップデート`,
  page: "ダウンロードページを開く",

  /** The line under the app's version, one for each state. */
  never: "アップデートは未確認です",
  off: "自動確認は無効です。「今すぐ確認」から手動で確認できます。",
  newest: (at: string) => `お使いのバージョンは最新です。(最終確認: ${at})`,
  checking: "確認中…",
  available: "新しいバージョンがあります。アップデート中も記憶を使用できます。",
  blocked: (waits: Work[]) => `${once(waits)}アップデートできます`,
  /** Null: as it is read out, without how far it is. */
  downloading: (amount: string | null) =>
    amount === null ? "ダウンロード中…" : `ダウンロード中(${amount})`,
  waiting: (waits: Work[]) =>
    `ダウンロード済みです。${once(waits)}自動でインストールします。`,
  installing: "インストール中です。完了後にCPersona+が再起動します。",
  readOnly: (version: string) =>
    `新しいバージョン${version}がありますが、CPersona+の現在の場所ではアップデートできません。ダウンロードページから入手してください。`,
  /** A newer version that needs a newer system, or that there is none of for this kind of
   *  computer. */
  unfit: (version: string) =>
    `新しいバージョン${version}は、このPCのOSに対応していません`,
  development: "開発用のビルドのため、アップデートを確認できません",
  /** The app's own looks have failed for days. */
  stale: (days: number, at: string | null) =>
    `${days}日間、アップデートを確認できていません${at === null ? "" : `(最終確認: ${at})`}`,
  notChecked: "アップデートの確認に失敗しました",
  failed,
  /** Inside those lines: a time of the same day. */
  today: (time: string) => `今日${time}`,

  /** After a new start that was to be of another version: under the app's version, and once
   *  over the memory screens, with the button beside it there. */
  notDone: (version: string) =>
    `${version}へのアップデートを完了できませんでした。現在のバージョンのまま使用できます。`,
  open: "「アップデート」を開く",

  /** A third row, while an update waits for the text of a memory that no screen shows, as the
   *  store cannot be read: over that text, and the button that takes it away. */
  draft: "作成中の記憶",
  clearDraft: "入力内容を消去",

  /** Under the two rows. */
  inner:
    "内蔵CPersonaの新しいバージョンは、別の場所に準備して動作を確認してから切り替えます。",

  /** In place of the rows, where the state could not be read. */
  lost: "アップデートの状態の取得に失敗しました",

  /** Two rows of the settings' "external communication" section. */
  network: {
    check: {
      name: "アップデートの確認",
      means:
        "1日1回、CPersona+のアップデートを確認します(「アップデート」で無効にできます)",
    },
    download: {
      name: "アップデートのダウンロード",
      means:
        "アップデートを開始した場合だけGitHubからCPersona+をダウンロードします",
    },
  },
};
