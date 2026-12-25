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

  it("promise the icon only while there is one", () => {
    expect(row("login", true, true)?.description).toBe(
      "メニューバーに常駐します。オフにしても、AIアプリでの記憶の使用には影響しません。",
    );
    expect(row("icon", true, true)?.description).toBe(
      "メニューバーからCPersonaサービスの状態の確認やCPersona+の終了ができます。",
    );
    for (const icon of [false, null]) {
      for (const r of rows(true, icon))
        expect(r.description).not.toContain("メニューバー");
      expect(row("icon", true, icon)?.description).toContain(
        "ウィンドウを閉じるとCPersona+が終了します。",
      );
    }
  });

  it("offer no icon where none can be shown, and say so", () => {
    const icon = row("icon", false, null);
    expect(icon).toMatchObject({ on: false, disabled: true });
    expect(icon?.description).toMatch(
      /^アイコンの表示に失敗したか、非対応です。/,
    );
    expect(row("icon", false, false)?.description).not.toContain("この環境");
  });

  it("leave out starting at login when the system does not say", () => {
    expect(rows(null, true).map((r) => r.setting)).toEqual(["icon"]);
  });

  it("name the place as the system does", () => {
    const titles = switchRows({ login: false, icon: true }, iconPlace(false));
    expect(titles[1].title).toBe("タスクトレイに表示");
    expect(titles[0].description).toMatch(/^タスクトレイに常駐します。/);
  });
});
