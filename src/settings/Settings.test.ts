import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { VIEWING } from "../remotes/viewingWords";
import type { SettingsSection } from "../screens";
import { Settings } from "./Settings";

vi.mock("../platform", () => ({ inApp: true, onMac: true }));

const drawn = (section: SettingsSection, shown: boolean, unset = false) =>
  renderToStaticMarkup(
    createElement(Settings, { section, shown, unset, onStore: () => {} }),
  );

describe("Settings", () => {
  // A section that stays while the window is closed shows, and lets the user copy,
  // what held before.
  it("has no section while the window is closed", () => {
    for (const [section, title] of [
      ["general", "一般"],
      ["graph", "グラフビュー"],
      ["network", "外部通信"],
      ["cpersona", "CPersona"],
      ["model", "埋め込みモデル"],
      ["update", "アップデート"],
      ["report", "不具合報告"],
      ["about", "このアプリについて"],
    ] as const)
      expect(drawn(section, false)).toBe(`<main><h1>${title}</h1></main>`);
    expect(drawn("report", true)).toContain('id="b-copy"');
    expect(drawn("about", true)).toContain("AGPL-3.0-only");
  });

  it("has the way to choose another store, once the setup, which has it too, is done", () => {
    expect(drawn("cpersona", true)).toContain('id="b-store-change"');
    expect(drawn("cpersona", true, true)).not.toContain("b-store-change");
    expect(drawn("network", true)).not.toContain("b-store-change");
  });

  // The two things of one name are apart: the graph view in the memories, and its limit.
  it("has the graph view's limit in a section of its own", () => {
    expect(drawn("graph", true)).toContain('id="gcap-n"');
    expect(drawn("general", true)).not.toContain("gcap-n");
  });

  it("has no heading that says the section's title again, nor a line where the switch says it all", () => {
    for (const section of ["graph", "cpersona"] as const)
      expect(drawn(section, true)).toMatch(
        /^<main><h1>[^<]*<\/h1><div class="box">/,
      );
    const html = drawn("graph", true);
    expect(html).toContain(
      '<div class="f1"><div>表示件数の上限</div></div><label class="numf">',
    );
    // The number and the switch are named without the title.
    expect(
      html.split('aria-label="グラフビューの表示件数の上限"'),
    ).toHaveLength(3);
  });

  it("lists what communicates with the outside, one line each", () => {
    const rows = [
      [
        "CPersonaのインストール",
        "セットアップ・修復・アップデート時にPython・CPersona・CEmbeddingをダウンロードします",
      ],
      [
        "埋め込みモデルのダウンロード",
        "許可した場合だけHugging Faceから約590MBをダウンロードします",
      ],
      [
        "外部の埋め込みサーバー",
        "記録先の設定で指定した場合だけ、記憶とエピソードの本文と検索語を送信します",
      ],
      [VIEWING.network, VIEWING.networkMeans],
      [
        "不具合報告・ソースコードへのリンク",
        "リンクをブラウザで表示し、自動送信はしません",
      ],
      [
        "アップデートの確認",
        "1日1回、CPersona+のアップデートを確認します(「アップデート」で無効にできます)",
      ],
      [
        "アップデートのダウンロード",
        "アップデートを開始した場合だけGitHubからCPersona+をダウンロードします",
      ],
    ].map(
      ([name, text]) =>
        `<div class="srow"><div class="f1"><div>${name}</div><div class="d path">${text}</div></div></div>`,
    );
    expect(drawn("network", true)).toBe(
      `<main><h1>外部通信</h1><p class="sub" style="margin:0">使用状況とクラッシュ報告は送信しません</p><div class="box">${rows.join("")}</div></main>`,
    );
  });
});
