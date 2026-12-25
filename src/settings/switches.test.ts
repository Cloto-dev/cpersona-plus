import { describe, expect, it } from "vitest";
import { iconPlace, type Setting, switchRows } from "./switches";

const rows = (login: boolean | null, icon: boolean | null) =>
  switchRows({ login, icon }, iconPlace(true));
const row = (setting: Setting, login: boolean | null, icon: boolean | null) =>
  rows(login, icon).find((r) => r.setting === setting);

describe("the general rows", () => {
  it("have the prototype's names and show each setting's own state", () => {
    expect(
      rows(true, false).map((r) => [r.id, r.title, r.on, r.disabled]),
    ).toEqual([
      ["sw-login", "ログイン時に起動", true, false],
      ["sw-tray", "メニューバーに表示", false, false],
    ]);
    expect(rows(false, true).map((r) => r.on)).toEqual([false, true]);
  });

  it("say what the icon is for, whichever way it is, and nothing of the login", () => {
    for (const icon of [true, false]) {
      expect(row("icon", true, icon)).toMatchObject({
        line: "オフの場合、ウィンドウを閉じるとCPersona+が終了します",
        warn: false,
      });
      expect(row("login", true, icon)?.line).toBeNull();
    }
  });

  it("offer no icon where none can be shown, and say so", () => {
    expect(row("icon", false, null)).toMatchObject({
      on: false,
      disabled: true,
      line: "アイコンの表示に失敗したか、非対応の環境です",
      warn: true,
    });
  });

  it("leave out starting at login when the system does not say", () => {
    expect(rows(null, true).map((r) => r.setting)).toEqual(["icon"]);
  });

  it("name the place as the system does", () => {
    const titles = switchRows({ login: false, icon: true }, iconPlace(false));
    expect(titles[1].title).toBe("タスクトレイに表示");
  });
});
