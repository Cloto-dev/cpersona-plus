// What the screens say of this part, in Japanese.
import type { Plan, Reason } from "../../connections/apps";

const STARTS: Record<Plan["starts"], string> = {
  uvx: "uvxで起動",
  pipx: "pipxで起動",
  uv: "uvで起動",
  command: "cpersonaコマンドで起動",
  python: "Pythonで起動",
  checkout: "ソースコードから起動",
};

const state = (connected: boolean): string =>
  connected ? "接続済み" : "未接続";

export const connections = {
  title: "AIアプリとの接続",
  loading: "AIアプリの設定を確認中…",
  failed: "AIアプリの設定の確認に失敗しました",
  /** No app is listed under the filter. */
  none: "該当するAIアプリはありません",

  buttons: {
    connect: "接続",
    install: "インストール",
    switch: "切り替え",
    switchPlugin: "プラグイン切り替え",
    undo: "元に戻す",
    disconnect: "解除",
    disconnectAll: "すべての接続を解除",
    howToApprove: "承認の手順",
    openSetup: "セットアップを開く",
    changeStore: "記録先を変更",
  },
  /** The buttons that agree to what a press of one above comes to, and the one that does not. */
  agree: {
    connect: "接続する",
    install: "インストールする",
    switch: "切り替える",
    undo: "元に戻す",
    disconnect: "解除する",
    cancel: "キャンセル",
  },

  /** A row's line. */
  line: {
    state,
    /** The state, and what there is to know beside it. */
    also: (connected: boolean, text: string) => `${state(connected)}、${text}`,
    missing: "未検出",
    busy: "処理中",
    checking: "確認中",
    needsApproval: "フックの承認が必要です",
    noPlugin: "CPersona+のプラグインがインストールされていません",
    otherPlugin: "別の配布元のCPersonaプラグインを使用中です",
    otherToo: "別のCPersonaの設定も残っています",
    through: (app: string) => `${app}の設定でCPersonaを使用する場合があります`,
    onlyPlugin: "プラグインのみインストール済みです",
  },

  /** Why a row cannot be changed, or was not. */
  reasons: {
    unsupported:
      "AIアプリが読み込む設定ファイルを特定できないため接続できません",
    not_opened:
      "インストール後にAIアプリを一度も起動していないため接続できません",
    unreadable: "AIアプリの設定ファイルの読み取りに失敗しました",
    other_install: "CPersona+以外でインストールしたCPersonaを使用中です",
    not_set_up: "初回セットアップが未完了のため接続できません",
    damaged: "インストールしたCPersonaの起動に失敗しました",
    store_settings:
      "同じ記録先を別のAIアプリが異なる設定で使用中のため接続できません",
    store_settings_last:
      "記録先の前回の設定がCPersona+と異なるため接続できません",
    newer: "使用中のCPersonaのバージョンが新しいため接続できません",
    no_command: "AIアプリのコマンドが見つからないため設定を変更していません",
    entry_lost: "変更中にCPersonaの設定が失われたため、再度接続が必要です",
    no_copy: "バックアップの作成に失敗したため設定を変更していません",
    plugin_settings: "settings.jsonを読み取れないため解除に失敗しました",
    remote: "ネットワーク上のCPersonaのため切り替え対象外です",
    not_told: "設定内容を確認できないため切り替えできません",
    unversioned: "CPersonaのバージョンを確認できないため切り替えできません",
    folder_only: "特定のフォルダーでのみ有効な設定のため切り替え対象外です",
    turned_off: "AIアプリ側で無効に設定されているため切り替えできません",
  } satisfies Partial<Record<Reason, string>>,
  /** The same where a switch is what cannot be made. */
  noSwitch: {
    not_set_up: "初回セットアップが未完了のため切り替えできません",
    store_settings:
      "同じ記録先を別のAIアプリが異なる設定で使用中のため切り替えできません",
    store_settings_last:
      "記録先の前回の設定がこのAIアプリと異なるため切り替えできません",
    newer: "使用中のCPersonaのバージョンが新しいため切り替えできません",
  } satisfies Partial<Record<Reason, string>>,
  notChanged: "設定の変更に失敗しました",
  notInstalled: "プラグインのインストールに失敗しました",
  notRemoved: "プラグインの削除に失敗しました",
  notUndone: "切り替え前の設定に戻せませんでした",
  installNeedsSetup: "初回セットアップが未完了のためインストールできません",

  /** What a press asks the user to agree to first. */
  asks: {
    beginsStore:
      "既存の記録先は追加の設定があるため使用できず、接続後は新しい空の記録先を使用します。既存の記憶は削除されません。",
    replacesPlugin:
      "別の配布元のCPersonaプラグインを削除し、CPersona+のプラグインをインストールします。",
    installEndsUndo: "インストール後は「元に戻す」を使用できません。",
    disconnectEndsUndo:
      "切り替えた設定を削除します。解除後は「元に戻す」を使用できません。",
    undo: "切り替え前のCPersonaが古いバージョンの場合、記録先の読み取りに失敗する場合があります。",
    disconnectAll:
      "CPersona+が追加・切り替えた設定とプラグインを削除します。設定ファイルのバックアップは事前に作成され、保存済みの記憶は削除されません。",
  },

  /** What switching the entry of another install does. */
  plan: {
    entry: "設定名",
    current: "現在のCPersona",
    currentIs: (version: string, starts: Plan["starts"]) =>
      `${version}(${STARTS[starts]})`,
    after: "切り替え後のCPersona",
    afterIs: (version: string) => `${version}(CPersona+付属)`,
    store: "記録先",
    keeps: "変更されない設定",
    names: (settings: string[]) => settings.join("、"),
    keepsNone: "なし",
    means: (app: string) =>
      `起動方法のみを変更し、現在のCPersonaと保存済みの記憶は削除しません。${app}の再起動後に有効になります。`,
    others: (apps: string[]) =>
      `同じ記録先を使用する${apps.join("、")}も、あわせて切り替えることを推奨します。`,
    undetected:
      "CPersona+が検出できない接続が同じ記録先を異なる設定で使用中の場合、切り替え後に一方の接続が拒否される場合があります。",
  },

  /** How the hooks are approved. */
  approval: {
    steps: [
      "Codexを開き、/hooksを入力します。",
      "CPersonaのフックを選択して承認します。",
      "承認後に「承認を確認」を押してください。",
    ],
    check: "承認を確認",
    notYet: "CodexのCPersonaのフックが未承認です。",
  },
};
