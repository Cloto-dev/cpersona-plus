// The settings screen's "embedding model" section: the model CPersona searches by
// meaning with, whether its files are in place, and fetching them once the user agrees,
// as the design prototype lays the facts out. There is one model for the user; the count
// of records without a vector is the store's that the screens read, so it names it.
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { type ApiError, apiGet, asApiError } from "../api";
import { Ways } from "../memory/Unavailable";
import { ASKING, again, HelpButton, NO_SERVICE, Nothing } from "../Nothing";
import { shortPath } from "../process/data";
import { useReplaced } from "../update/useUpdate";
import { useShown } from "../useShown";
import { W } from "../words";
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

const SAYS = W.settings.model;

export function EmbeddingModel() {
  const shown = useShown();
  const ways = useContext(Ways);
  const { asked, ask, verify, asking, press } = useEmbedding(shown, ways.stage);
  const { counted, count } = useMissing(shown, ways.stage);
  const [home, setHome] = useState("");
  useEffect(() => {
    askHome().then(setHome);
  }, []);

  const replaced = useReplaced();
  const status = asked.state === "ready" ? asked.status : null;
  // While a download or a check runs there is nothing to press for another.
  const offer = status?.running ? null : (status?.offer ?? null);

  return (
    <>
      {status?.state === "unavailable" && (
        <div className="box">
          <Nothing
            line={SAYS.notSupported}
            help={{
              id: "b-model-update",
              label: SAYS.update,
              onPress: ways.setup,
            }}
          />
        </div>
      )}
      {status?.state === "not_set_up" && (
        <div className="box">
          <Nothing
            line={SAYS.notSetUp}
            help={{
              id: "b-model-setup",
              label: SAYS.openSetup,
              onPress: ways.setup,
            }}
          />
        </div>
      )}
      <div className="box kv" style={{ border: "1px solid var(--line)" }}>
        {status?.model && <Facts status={status} model={status.model} />}
        <span className="k2">{SAYS.facts.missing}</span>
        <MissingVectors counted={counted} home={home} />
        {status?.dir && (
          <>
            <span className="k2">{SAYS.facts.dir}</span>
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
        <Problem text={SAYS.lost} detail={asked.detail} />
      )}
      {offer && asking && (
        <Consent
          text={consentText(offer)}
          replaced={replaced}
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
            {SAYS.verifyAgain}
          </button>
        )}
        {status && offer && !asking && (
          <button
            type="button"
            className="btn p"
            id="b-download"
            disabled={replaced}
            title={replaced ? W.update.installing : undefined}
            onClick={() => press("download")}
          >
            {downloadLabel(status)}
          </button>
        )}
        {(asked.state === "failed" || counted.state === "failed") && (
          <HelpButton
            help={again("b-model-again", () => {
              if (asked.state === "failed") ask();
              if (counted.state === "failed") count();
            })}
          />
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
      <span className="k2">{SAYS.facts.model}</span>
      <span>{modelName(model)}</span>
      <span className="k2">{SAYS.facts.check}</span>
      <span className={check.warn ? "w" : undefined}>{check.text}</span>
      {size !== null && (
        <>
          <span className="k2">{SAYS.facts.size}</span>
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
              ? SAYS.verifyingFiles
              : SAYS.downloadingModel}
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
          {detail && <div className="d said">{W.settings.cause(detail)}</div>}
        </div>
      </div>
    </div>
  );
}

function Consent(props: {
  text: string;
  replaced: boolean;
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
          <div>{SAYS.asks}</div>
          <div className="d said">{props.text}</div>
        </div>
        <button
          type="button"
          className="btn"
          id="b-download-no"
          onClick={props.onCancel}
        >
          {W.settings.cancel}
        </button>
        <button
          type="button"
          className="btn p"
          id="b-download-yes"
          disabled={props.replaced}
          title={props.replaced ? W.update.installing : undefined}
          onClick={props.onAgree}
        >
          {SAYS.download}
        </button>
      </div>
    </div>
  );
}

type Counted =
  | { state: "loading" }
  | { state: "failed"; error: ApiError | null }
  | { state: "ready"; missing: Missing; store: string | null };

async function countMissing(): Promise<Counted> {
  try {
    const missing = readMissing(await apiGet("state"));
    if (!missing) return { state: "failed", error: null };
    return { state: "ready", missing, store: await askStore() };
  } catch (e) {
    return { state: "failed", error: asApiError(e) };
  }
}

/** Counted while the window is open, when the setup, which starts the service, came further
 *  (`stage`), and again with `count`. */
function useMissing(shown: boolean, stage: string) {
  const [counted, setCounted] = useState<Counted>({ state: "loading" });
  const live = useRef(false);
  const read = useCallback(() => {
    countMissing().then((next) => live.current && setCounted(next));
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `stage` only has it count again
  useEffect(() => {
    if (!shown) return;
    live.current = true;
    read();
    return () => {
      live.current = false;
    };
  }, [shown, stage, read]);
  const count = () => {
    setCounted({ state: "loading" });
    read();
  };
  return { counted, count };
}

function MissingVectors({ counted, home }: { counted: Counted; home: string }) {
  if (counted.state === "loading") return <span>{ASKING}</span>;
  if (counted.state === "failed")
    // A service that is not used stops by itself, so that none answers is not a problem yet.
    return counted.error?.kind === "unreachable" ? (
      <span className="d">{NO_SERVICE}</span>
    ) : (
      <span className="w">{SAYS.missingLost}</span>
    );
  return (
    <span>
      {missingText(counted.missing)}
      {counted.store && (
        <span className="d path">
          {SAYS.store}{" "}
          <span className="mono2">{shortPath(counted.store, home)}</span>
        </span>
      )}
    </span>
  );
}
