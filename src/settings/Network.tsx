// The settings screen's "network" section: what the app and the CPersona it sets up
// communicate with outside this computer. What this list leaves out is in the README; a
// change that adds something belongs in one of the two.
const REASONS = [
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
];

export function Network() {
  return (
    <>
      <p className="sub" style={{ margin: 0 }}>
        CPersona+とCPersonaの外部との通信の一覧です。使用状況やクラッシュ報告は送信しません。
      </p>
      <div className="box">
        {REASONS.map(([name, text]) => (
          <div className="tr" key={name}>
            <div className="w">{name}</div>
            <div className="f1 d">{text}</div>
          </div>
        ))}
      </div>
    </>
  );
}
