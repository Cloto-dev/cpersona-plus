// What the screens say of this part, in Japanese.
import { fmt } from "../../format";
import type { ProcessState, Verb, Way } from "../../process/data";

// Two read the other way round than they are named: "stopped" waits for the next use, which
// starts it, whether it was paused or went without use for a while, and "paused" is the held
// stop, which lasts until the service is started. The embedding server takes the same words.
// No other row says 待機中 of something else.
const STATES: Record<ProcessState, string> = {
  running: "実行中",
  stopped: "待機中",
  paused: "停止中",
  starting: "起動中",
};

const DAMAGED = "インストールしたCPersonaの起動に失敗しました";

/** Whole numbers of 1 MB, and tenths of 1 GB. */
const mb = (n: string) => `${n}MB`;
const gb = (n: string) => `${n}GB`;

export const process = {
  title: "プロセス",
  loading: "サービスの状態を確認中…",
  failed: "サービスの状態の取得に失敗しました",
  /** The list of them at the side. */
  stores: "記録先",
  noStores: "なし",
  service: "CPersonaサービス",
  /** The heading over the embedding server. */
  shared: "全記録先で共有(このPC)",
  log: "ログを表示",

  states: STATES,
  /** The word instead of 待機中 for one that no AI app starts at its next use. */
  unstarted: "未起動",
  mb,
  gb,
  /** The line of one that runs, with what is known of it. */
  running: (version: string | null, memory: string | null) =>
    [
      STATES.running,
      version && `バージョン${version}`,
      memory && `メモリ${memory}`,
    ]
      .filter(Boolean)
      .join("、"),
  /** The line of a store's service that does not run, with what follows from that. */
  lines: {
    stopped: `${STATES.stopped}、次に記憶を使用する時に自動で起動します`,
    paused: `${STATES.paused}、起動するまでAIアプリから記憶を使用できません`,
    starting: STATES.starting,
  },
  /** The embedding server's while the user keeps it stopped. */
  embeddingHeld: `${STATES.paused}、起動するまで検索はキーワード検索のみです`,

  verbs: { pause: "一時停止", hold: "停止", start: "起動" } satisfies Record<
    Verb,
    string
  >,
  notDone: {
    pause: "一時停止に失敗しました",
    hold: "停止に失敗しました",
    start: "起動に失敗しました",
  } satisfies Record<Verb, string>,
  notPausedBusy: "埋め込みの追加中のため一時停止できませんでした",
  notUpdated: "アップデートに失敗しました",

  /** What is asked before the embedding server is stopped, and what follows. */
  holdAsks: "CEmbeddingを停止しますか？",
  holdMeans:
    "起動するまで、すべての記録先で検索はキーワード検索のみになります。新しい記憶への埋め込みの追加も停止します",

  /** What is wrong with a service. */
  stuck: {
    outdated: "CPersonaのバージョンが古いため起動と停止ができません",
    damaged: DAMAGED,
    notSetUp: "セットアップが未完了のため起動できません",
    oldApps: "AIアプリのCPersonaが2.7未満のため自動で起動しません",
    behind: "バージョンが古いため一部機能を使用できません",
    leftHeld: "停止の設定が残っているため一部のAIアプリで使用できません",
  },
  /** Why no store is listed. */
  noStore: {
    damaged: DAMAGED,
    notSetUp: "セットアップが未完了です",
    unused: "このPCで使用中の記録先はありません",
  },
  /** The buttons for what helps, but the one to the connections. */
  ways: {
    setup: "セットアップを開く",
    renew: "アップデート",
    update: "アップデート",
  } satisfies Omit<Record<Way, string>, "connections">,

  /** The row for the embeddings. */
  vectors: {
    /** Its name while no model is known. */
    name: "埋め込みモデル",
    remote: "リモート",
    remoteMeans: "埋め込みの計算は別のコンピューター上で行われます",
    add: "今すぐ追加",
    openModel: "モデルの設定を開く",

    stopped: "サービスが実行中でないため埋め込みの状態を確認できません",
    off: "この記録先の埋め込みは無効で、検索はキーワード検索のみです",
    notSetUp: "埋め込みモデルが未ダウンロードで、検索はキーワード検索のみです",
    noServer:
      "別の方法でインストールしたCPersonaがCEmbeddingに非対応のため、検索はキーワード検索のみです",
    held: "CEmbeddingが停止中のため、検索はキーワード検索のみです",
    unreadable: "埋め込みの状態の取得に失敗しました",
    repairing: (left: number) => `修復・追加中、残り${fmt(left)}件です`,
    done: "埋め込み追加済み",
    unavailable: "埋め込みモデルが使用不可のため、検索はキーワード検索のみです",
    adding: (done: number, total: number) =>
      `追加中、${fmt(total)}件中${fmt(done)}件完了`,
    queued: (left: number) => `追加待ち、残り${fmt(left)}件です`,
    interrupted: (left: number) =>
      `埋め込みモデルが使用不可のため中断中、残り${fmt(left)}件です`,
    someFailed: (failed: number, left: number) =>
      `${fmt(failed)}件の追加に失敗、未追加は合計${fmt(left)}件です`,
    without: (left: number) =>
      `埋め込みのない記録が${fmt(left)}件、自動追加は停止中です`,

    /** What came of a press of the button. */
    addFailed: "追加が途中で失敗しましたが、追加済みの分は保存済みです",
    addBusy: "記録先の修復中のため埋め込みを追加できませんでした",
  },
};
