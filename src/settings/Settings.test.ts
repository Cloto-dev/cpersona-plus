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
        "初回セットアップのとき、およびCPersonaを修復または更新するときに、PythonとCPersonaがダウンロードされます。",
      ],
      [
        "埋め込みモデルのダウンロード",
        "許可したときのみ、Hugging Faceから約590MBがダウンロードされます。",
      ],
      [
        "外部の埋め込みサーバー",
        "記録先で外部の埋め込みサーバーを使用する設定にしているときのみ、記憶とエピソードの本文と検索語がそのサーバーに送信されます。初期設定では使用されません。",
      ],
      [
        "不具合報告・ソースコードへのリンク",
        "押すとブラウザでページが開きます。不具合報告の要約は自動では送信されません。",
      ],
    ].map(
      ([name, text]) =>
        `<div class="tr"><div class="w">${name}</div><div class="f1 d">${text}</div></div>`,
    );
    expect(drawn("network", true)).toBe(
      `<main><h1>外部通信</h1><p class="sub" style="margin:0">CPersona+が外部と通信するのは、以下の一覧の場合のみです。使用状況およびクラッシュ報告は送信されません。</p><div class="box">${rows.join("")}</div></main>`,
    );
  });
});
