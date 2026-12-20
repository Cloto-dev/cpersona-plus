// The memory screens when the store cannot be read.
import type { ApiError } from "../api";

export function Unavailable({
  error,
  onRetry,
}: {
  error: ApiError;
  onRetry: () => void;
}) {
  const unreachable = error.kind === "unreachable";
  return (
    <main>
      <div>
        <h1>
          {unreachable
            ? "CPersonaサービスに接続できません"
            : "記憶を読み込めませんでした"}
        </h1>
        <p className="sub">
          {unreachable
            ? "このPCでCPersonaサービスが起動していないか、応答していません。CPersonaを接続したAIアプリが記憶を使用すると自動で起動し、起動後に「もう一度読み込む」を押すと再接続され、記憶が表示されます。"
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
      <div>
        <button type="button" className="btn p" id="b-retry" onClick={onRetry}>
          もう一度読み込む
        </button>
      </div>
    </main>
  );
}
