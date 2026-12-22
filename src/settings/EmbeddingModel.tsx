// The settings screen's "embedding model" section: the model CPersona searches by
// meaning with, whether its files are in place, and fetching them once the user agrees,
// as the design prototype lays the facts out. There is one model for the user; the count
// of records without a vector is the store's that the screens read, so it names it.
import { useEffect, useRef, useState } from "react";
import { type ApiError, apiGet, asApiError } from "../api";
import { shortPath } from "../process/data";
import { useShown } from "../useShown";
import {
  amountText,
  canVerify,
  checkText,
  consentText,
  downloadLabel,
  type EmbeddingProgress,
  type EmbeddingStatus,
  failureText,
  filled,
  type Missing,
  missingText,
  modelName,
  modelSize,
  readMissing,
  sizeText,
} from "./embedding";
import { askHome, askStore } from "./store";
import { useEmbedding } from "./useEmbedding";

export function EmbeddingModel() {
  const shown = useShown();
  const { asked, ask, verify, asking, press } = useEmbedding(shown);
  const [home, setHome] = useState("");
  useEffect(() => {
    askHome().then(setHome);
  }, []);

  const status = asked.state === "ready" ? asked.status : null;
  // While a download or a check runs there is nothing to press for another.
  const offer = status?.running ? null : (status?.offer ?? null);

  return (
    <>
      {status?.state === "unavailable" && (
        <p className="sub" style={{ margin: 0 }}>
          インストールされているCPersonaは、埋め込みモデルの管理に対応していません。
        </p>
      )}
      {status?.state === "not_set_up" && (
        <p className="sub" style={{ margin: 0 }}>
          CPersonaのセットアップが完了していないため、埋め込みモデルを管理できません。
        </p>
      )}
      <div className="box kv" style={{ border: "1px solid var(--line)" }}>
        {status?.model && <Facts status={status} model={status.model} />}
        <span className="k2">埋め込み欠損</span>
        <MissingVectors shown={shown} home={home} />
        {status?.dir && (
          <>
            <span className="k2">保存先</span>
            <span className="mono2 path" style={{ paddingTop: 2 }}>
              {shortPath(status.dir, home)}
            </span>
          </>
        )}
      </div>
      {status?.running && status.running.received > 0 && (
        <Running progress={status.running} />
      )}
      {status?.failure && !status.running && (
        <Problem
          text={failureText(status.failure.reason)}
          detail={status.failure.detail}
        />
      )}
      {asked.state === "failed" && (
        <Problem
          text="埋め込みモデルの状態を確認できませんでした。"
          detail={asked.detail}
        />
      )}
      {offer && asking && (
        <Consent
          text={consentText(offer)}
          onAgree={() => press("agree")}
          onCancel={() => press("cancel")}
        />
      )}
      <div className="btns">
        {status && canVerify(status) && (
          <button
            type="button"
            className="btn"
            id="b-verify"
            disabled={status.running !== null}
            onClick={verify}
          >
            再検証
          </button>
        )}
        {status && offer && !asking && (
          <button
            type="button"
            className="btn p"
            id="b-download"
            onClick={() => press("download")}
          >
            {downloadLabel(status)}
          </button>
        )}
        {asked.state === "failed" && (
          <button
            type="button"
            className="btn"
            id="b-model-again"
            onClick={() => ask()}
          >
            もう一度読み込む
          </button>
        )}
      </div>
    </>
  );
}

function Facts({ status, model }: { status: EmbeddingStatus; model: string }) {
  const check = checkText(status, new Date());
  const size = modelSize(status);
  return (
    <>
      <span className="k2">モデル</span>
      <span>{modelName(model)}</span>
      <span className="k2">検証</span>
      <span className={check.warn ? "w" : undefined}>{check.text}</span>
      {size !== null && (
        <>
          <span className="k2">サイズ</span>
          <span>{sizeText(size)}</span>
        </>
      )}
    </>
  );
}

/** How far a download is. A check of the whole files reports no amount, and shows in
 *  words only (Facts). */
function Running({ progress }: { progress: EmbeddingProgress }) {
  const share = filled(progress);
  if (share === null && progress.stage === "verify") return null;
  return (
    <div className="box">
      <div className="srow">
        <div className="f1">
          <div>
            {progress.stage === "verify"
              ? "ダウンロードしたモデルを検証しています"
              : "埋め込みモデルをダウンロードしています"}
          </div>
          <div className="d">
            {amountText(progress.received, progress.total)}
          </div>
        </div>
        {share !== null && (
          <span className="pb w120" aria-hidden="true">
            <i style={{ width: `${share}%` }} />
          </span>
        )}
      </div>
    </div>
  );
}

function Problem({ text, detail }: { text: string; detail: string }) {
  return (
    <div className="box">
      <div className="srow">
        <div className="f1" role="alert">
          <div className="d w">{text}</div>
          {detail && <div className="d said">エラー内容: {detail}</div>}
        </div>
      </div>
    </div>
  );
}

function Consent(props: {
  text: string;
  onAgree: () => void;
  onCancel: () => void;
}) {
  // The button that opened this is gone, so the keyboard starts here.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  // Cancel stands first, where the button that opened this stood: a double click on
  // that one does not agree.
  return (
    <div className="box" ref={box} tabIndex={-1} style={{ outline: "none" }}>
      <div className="srow">
        <div className="f1">
          <div>埋め込みモデルのダウンロード</div>
          <div className="d said">{props.text}</div>
        </div>
        <button
          type="button"
          className="btn"
          id="b-download-no"
          onClick={props.onCancel}
        >
          キャンセル
        </button>
        <button
          type="button"
          className="btn p"
          id="b-download-yes"
          onClick={props.onAgree}
        >
          ダウンロード
        </button>
      </div>
    </div>
  );
}

type Counted =
  | { state: "loading" }
  | { state: "failed"; error: ApiError | null }
  | { state: "ready"; missing: Missing; store: string | null };

function MissingVectors({ shown, home }: { shown: boolean; home: string }) {
  const [counted, setCounted] = useState<Counted>({ state: "loading" });
  useEffect(() => {
    if (!shown) return;
    let live = true;
    const count = async (): Promise<Counted> => {
      const missing = readMissing(await apiGet("state"));
      if (!missing) return { state: "failed", error: null };
      return { state: "ready", missing, store: await askStore() };
    };
    count()
      .catch((e): Counted => ({ state: "failed", error: asApiError(e) }))
      .then((next) => live && setCounted(next));
    return () => {
      live = false;
    };
  }, [shown]);
  if (counted.state === "loading") return <span>確認しています…</span>;
  if (counted.state === "failed")
    return (
      <span className="d">
        {counted.error?.kind === "unreachable"
          ? "CPersonaサービスに接続できません"
          : "件数を読み込めませんでした"}
      </span>
    );
  return (
    <span>
      {missingText(counted.missing)}
      {counted.store && (
        <span className="d path">
          {"記録先 "}
          <span className="mono2">{shortPath(counted.store, home)}</span>
        </span>
      )}
    </span>
  );
}
