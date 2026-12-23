// The settings screen's "network" section: what the app and the CPersona it sets up
// communicate with outside this computer. What this list leaves out is in the README; a
// change that adds something belongs in one of the two.
const REASONS = [
  [
    "初回セットアップ",
    "初回の1度のみ、PythonとCPersonaがダウンロードされます。",
  ],
  [
    "埋め込みモデルのダウンロード",
    "許可したときのみ、huggingface.coから約590MBがダウンロードされます。",
  ],
  [
    "外部の埋め込みサーバー",
    "記録先の設定で外部の埋め込みサーバーを指定しているときのみ、記憶の本文と検索語がそのサーバーに送信されます。初期設定では使用されません。",
  ],
  [
    "不具合の報告",
    "報告ページがブラウザーで開かれるのみで、要約は自動では送信されません。",
  ],
];

export function Network() {
  return (
    <>
      <p className="sub" style={{ margin: 0 }}>
        CPersona+が外部と通信するのは、以下の一覧の場合のみです。使用状況およびクラッシュ報告は送信されません。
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
