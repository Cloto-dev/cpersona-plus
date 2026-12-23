// The memory screens when the store cannot be read, or not ranked for the search
// applied, which can then be cleared.
import type { ApiError } from "../api";

export function Unavailable({
  error,
  onRetry,
  onClear,
}: {
  error: ApiError;
  onRetry: () => void;
  /** Clears the search that failed. */
  onClear?: () => void;
}) {
  const unreachable = error.kind === "unreachable";
  return (
    <main>
      <div>
        <h1>
          {unreachable
            ? "CPersonaサービスに接続できません"
            : onClear
              ? "検索に失敗しました"
              : "記憶を読み込めませんでした"}
        </h1>
        <p className="sub">
          {unreachable
            ? "このPCでCPersonaサービスが起動していないか、応答していません。CPersonaを接続したAIアプリが記憶を使用すると自動で起動し、起動後に「もう一度読み込む」を押すと再接続され、記憶が表示されます。"
            : onClear
              ? "CPersonaサービスは応答しましたが、エラーを返しました。下の「エラー内容」を確認してください。"
              : "CPersonaサービスは応答しましたが、エラーが返されたため記憶を読み込めませんでした。"}
        </p>
      </div>
      {unreachable ? null : (
        <div className="box">
          <div className="row">
            <span className="s">エラー内容</span>
            <span className="f1">{error.message}</span>
          </div>
        </div>
      )}
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" className="btn p" id="b-retry" onClick={onRetry}>
          もう一度読み込む
        </button>
        {onClear && (
          <button type="button" className="btn" id="b-sclear" onClick={onClear}>
            検索を解除
          </button>
        )}
      </div>
    </main>
  );
}
