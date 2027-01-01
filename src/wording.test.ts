// The register of what the screens say: the standard wording of software, not speech, and
// one word for one thing.
import ts from "typescript";
import { expect, it } from "vitest";

const JAPANESE = /[\u3040-\u30ff\u4e00-\u9fff]/;

/** What is not written, and what is written instead. */
const NOT: [RegExp, string][] = [
  [/この端末|このパソコン/, "このPC"],
  [/まだ/, "nothing: 記憶はありません。"],
  [/ほかの/, "別の, その他の"],
  [/もう一度読み込/, "再読み込み"],
  [/検索を解除/, "検索をクリア"],
  [/選[ぶばびん]/, "選択"],
  // But for お使いのバージョン, as systems say it of their own.
  [/使(?!いのバージョン)[うえいっ]/, "使用"],
  [/導入/, "インストール"],
  [/未対応/, "非対応"],
  [/利用/, "使用"],
  [/似て/, "類似"],
  [/照合/, "検証"],
  [
    /確かめ|繋|つなぐ|つなげ|頼|集め|置き場所|用意|覚え/,
    "確認, 接続 and the like",
  ],
  [/ことがあ[りる]/, "場合があります"],
  [/付属(の|する)もの/, "付属するCPersona"],
  [
    /新しいほう|しばらく|後ほど|開き直|今すぐ(?!追加|確認)|より前|でのみ見つか/,
    "最新, 完了後, 再起動, 未満 and the like",
  ],
  [/することができ|が可能です/, "できます"],
  // Not of a state that lasts: a damaged file, too little space.
  [/(?<!破損|不足)(して|待って)います(…|$)/, "a noun and 中, for what goes on"],
  [/[（）]/, "()"],
  [
    /[\u3040-\u30ff\u4e00-\u9fff] [0-9A-Za-z(]|[0-9A-Za-z)] [\u3040-\u30ff\u4e00-\u9fff]/,
    "no space beside Latin letters and digits",
  ],
];

/** The Japanese texts of a source file, without its comments. */
function texts(file: string, text: string): string[] {
  const kind = file.endsWith(".js") ? ts.ScriptKind.JS : ts.ScriptKind.TSX;
  const tree = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    kind,
  );
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isStringLiteralLike(node) ||
      ts.isJsxText(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddleOrTemplateTail(node)
    )
      // The markup in the graph's own templates is left out.
      found.push(...node.text.split(/<[^>]*>|\n/).map((t) => t.trim()));
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found.filter((t) => JAPANESE.test(t));
}

const files = import.meta.glob<string>(
  ["./**/*.{ts,tsx,js}", "!./**/*.test.*"],
  { query: "?raw", import: "default", eager: true },
);

it("says things as software does, and each with one word", () => {
  const said = Object.entries(files).flatMap(([f, text]) =>
    texts(f, text).map((t) => ({ f, t })),
  );
  // The texts are found at all, those of the graph too.
  expect(said.length).toBeGreaterThan(400);
  expect(said.some(({ f }) => f.endsWith("words/ja/graph.ts"))).toBe(true);
  const wrong = said.flatMap(({ f, t }) =>
    NOT.filter(([word]) => word.test(t)).map(
      ([, right]) => `${f}: ${t} → ${right}`,
    ),
  );
  expect(wrong).toEqual([]);
});

it("has all that it says where the other language has it too", () => {
  const elsewhere = Object.entries(files)
    .filter(([f]) => !f.startsWith("./words/ja/"))
    .flatMap(([f, text]) => texts(f, text).map((t) => `${f}: ${t}`));
  // The language's own name, for who looks for it among the others.
  expect(elsewhere).toEqual(["./lang.ts: 日本語"]);
});
