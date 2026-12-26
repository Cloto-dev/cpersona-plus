// The settings screen's "network" section: what the app and the CPersona it sets up
// communicate with outside this computer. What this list leaves out is in
// docs/privacy.md; a change that adds something belongs there, and here unless it is left out.
import { inApp } from "../platform";
import { VIEWING } from "../remotes/viewingWords";
import { Row } from "./Row";

const REASONS = [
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
  // Only the app has servers registered.
  ...(inApp ? [[VIEWING.network, VIEWING.networkMeans]] : []),
  [
    "不具合報告・ソースコードへのリンク",
    "リンクをブラウザで表示し、自動送信はしません",
  ],
];

export function Network() {
  return (
    <>
      <p className="sub" style={{ margin: 0 }}>
        使用状況とクラッシュ報告は送信しません
      </p>
      <div className="box">
        {REASONS.map(([name, text]) => (
          <Row name={name} line={text} key={name} />
        ))}
      </div>
    </>
  );
}
