// The settings screen's "general" rows, worked out from the settings as the app's
// process finds them. A row says only what holds in the state it is shown in.

/** What the `general` command answers. null: the app cannot offer the setting. */
export interface GeneralSettings {
  login: boolean | null;
  /** null when the desktop shows no icons, or the app's could not be made. */
  icon: boolean | null;
}

export type Setting = keyof GeneralSettings;

export interface SwitchRow {
  setting: Setting;
  /** The switch's id, by the prototype's name for it. */
  id: string;
  title: string;
  description: string;
  on: boolean;
  /** The switch cannot be used. */
  disabled: boolean;
}

/** Where the app's icon is, as each system calls it. */
export const iconPlace = (onMac: boolean) =>
  onMac ? "メニューバー" : "タスクトレイ";

/** `place` is where the icon is (`iconPlace`). */
export function switchRows(now: GeneralSettings, place: string): SwitchRow[] {
  const rows: SwitchRow[] = [];
  if (now.login !== null)
    rows.push({
      setting: "login",
      id: "sw-login",
      title: "ログイン時に起動",
      // Without its icon the app does not stay there: it opens its window.
      description: `${now.icon ? `${place}に常駐します。` : ""}CPersona+を閉じていても、AIアプリが記憶を使用するときにCPersonaが起動します。`,
      on: now.login,
      disabled: false,
    });
  rows.push({
    setting: "icon",
    id: "sw-tray",
    title: `${place}に表示`,
    description: now.icon
      ? `${place}のアイコンのメニューから、CPersonaのサービス状態の確認とCPersona+の終了ができます。`
      : `${now.icon === null ? "この環境はアイコンの表示に対応していません。" : ""}アイコンが表示されないため、ウィンドウを閉じるとCPersona+が終了します。`,
    on: now.icon === true,
    disabled: now.icon === null,
  });
  return rows;
}
