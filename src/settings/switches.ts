// The settings screen's "general" rows, worked out from the settings as the app's
// process finds them.
import { W } from "../words";

const SAYS = W.settings.general;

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
  /** What is said under the title; null where the title says it all. */
  line: string | null;
  /** The line is a problem. */
  warn: boolean;
  on: boolean;
  /** The switch cannot be used. */
  disabled: boolean;
}

/** Where the app's icon is, as each system calls it. */
export const iconPlace = (onMac: boolean) =>
  onMac ? SAYS.menuBar : SAYS.taskTray;

/** `place` is where the icon is (`iconPlace`). */
export function switchRows(now: GeneralSettings, place: string): SwitchRow[] {
  const rows: SwitchRow[] = [];
  if (now.login !== null)
    rows.push({
      setting: "login",
      id: "sw-login",
      title: SAYS.login,
      line: null,
      warn: false,
      on: now.login,
      disabled: false,
    });
  rows.push({
    setting: "icon",
    id: "sw-tray",
    title: SAYS.showIn(place),
    line: now.icon === null ? SAYS.noIcon : SAYS.iconMeans,
    warn: now.icon === null,
    on: now.icon === true,
    disabled: now.icon === null,
  });
  return rows;
}
