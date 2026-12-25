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

  it("groups the general section, with no line where the switch says it all", () => {
    const html = drawn("general", true);
    // Starting at login and the list of tools wait for an answer, and have no row before.
    expect(
      html.match(/<h2 class="gsh">[^<]*/g)?.map((h) => h.slice(16)),
    ).toEqual(["グラフビュー", "CPersona"]);
    expect(html).toContain(
      '<div class="f1"><div>表示件数の上限</div></div><label class="numf">',
    );
    // The number and the switch are named without the heading.
    expect(
      html.split('aria-label="グラフビューの表示件数の上限"'),
    ).toHaveLength(3);
  });

  it("lists what communicates with the outside, one line each", () => {
    const rows = [
      [
        "CPersonaのインストール",
        "セットアップ・修復・アップデート時にPythonとCPersonaをダウンロードします",
      ],
      [
        "埋め込みモデルのダウンロード",
        "許可した場合だけHugging Faceから約590MBをダウンロードします",
      ],
      [
        "外部の埋め込みサーバー",
        "記録先の設定で指定した場合だけ、記憶とエピソードの本文と検索語を送信します",
      ],
      [
        "不具合報告・ソースコードへのリンク",
        "リンクをブラウザで表示し、自動送信はしません",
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
