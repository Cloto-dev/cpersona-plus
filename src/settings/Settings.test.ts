import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Settings } from "./Settings";

vi.mock("../platform", () => ({ inApp: true, onMac: true }));

const drawn = (
  section: "general" | "network" | "report" | "about",
  shown: boolean,
  unset = false,
) =>
  renderToStaticMarkup(
    createElement(Settings, { section, shown, unset, onStore: () => {} }),
  );

describe("Settings", () => {
  // A section that stays while the window is closed shows, and lets the user copy,
  // what held before.
  it("has no section while the window is closed", () => {
    for (const [section, title] of [
      ["general", "一般"],
      ["network", "外部通信"],
      ["report", "不具合報告"],
      ["about", "このアプリについて"],
    ] as const)
      expect(drawn(section, false)).toBe(`<main><h1>${title}</h1></main>`);
    expect(drawn("report", true)).toContain('id="b-copy"');
    expect(drawn("about", true)).toContain("AGPL-3.0-only");
  });

  it("has the way to choose another store, once the setup, which has it too, is done", () => {
    expect(drawn("general", true)).toContain('id="b-store-change"');
    expect(drawn("general", true, true)).not.toContain("b-store-change");
    expect(drawn("network", true)).not.toContain("b-store-change");
  });

  it("has the graph view's limit in its general section", () => {
    expect(drawn("general", true)).toContain('id="gcap-n"');
    expect(drawn("network", true)).not.toContain("gcap-n");
  });

  it("lists what communicates with the outside, laid out as the prototype has it", () => {
    const rows = [
      [
        "CPersonaのインストール",
        "初回セットアップ・修復・アップデート時に、PythonとCPersonaをダウンロードします。",
      ],
      [
        "埋め込みモデルのダウンロード",
        "許可したときのみ、Hugging Faceから約590MBがダウンロードされます。",
      ],
      [
        "外部の埋め込みサーバー",
        "記録先の設定で外部の埋め込みサーバーを指定した場合のみ、記憶とエピソードの本文、検索語を送信します。初期設定では使用しません。",
      ],
      [
        "不具合報告・ソースコードへのリンク",
        "リンクを選択するとブラウザで表示します。不具合報告の要約は自動送信しません。",
      ],
    ].map(
      ([name, text]) =>
        `<div class="tr"><div class="w">${name}</div><div class="f1 d">${text}</div></div>`,
    );
    expect(drawn("network", true)).toBe(
      `<main><h1>外部通信</h1><p class="sub" style="margin:0">CPersona+とCPersonaの外部との通信の一覧です。使用状況やクラッシュ報告は送信しません。</p><div class="box">${rows.join("")}</div></main>`,
    );
  });
});
