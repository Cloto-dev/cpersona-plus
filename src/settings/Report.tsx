// The settings screen's "report" section: a summary of the app's state to read, copy
// and post by hand. Nothing is sent from here. The summary is what the desktop app
// knows of the computer, so a browser is offered only the page to report on.
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { AppStatus } from "../connections/apps";
import { again, Nothing } from "../Nothing";
import { inApp } from "../platform";
import type { Stores } from "../process/data";
import { W } from "../words";
import { ISSUES_URL } from "./appInfo";
import { type Asks, followFacts } from "./facts";
import { type Computer, type Facts, report, type Setup } from "./summary";

/** None of these counts as use of a CPersona service. */
const ASKS: Asks = {
  app: getVersion,
  computer: () => invoke<Computer>("computer"),
  setup: () =>
    invoke<{ state: Setup }>("provision_state").then(({ state }) => state),
  stores: () => invoke<Stores>("services"),
  apps: () => invoke<AppStatus[]>("connections_status"),
};

const NAMES = Object.keys(ASKS) as (keyof Facts)[];

const SAYS = W.settings.report;

type Copied = "no" | "done" | "failed";

export function Report() {
  const [answers, setAnswers] = useState<Facts>({});
  // What was known when the user asked again, which stands until each new answer.
  const [before, setBefore] = useState<Facts>({});
  const [asks, setAsks] = useState(0);
  const [copied, setCopied] = useState<Copied>("no");
  const shown = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `asks` counts the retries
  useEffect(() => {
    if (!inApp) return;
    const end = followFacts(ASKS, setAnswers, window);
    return () => {
      end();
      clearTimeout(timer.current);
    };
  }, [asks]);

  const facts = { ...before, ...answers };
  // Each fact is told of once it was asked for, also when it could not be had. What is lost
  // is said when all were, as until then more can come.
  const lost = NAMES.every((n) => n in facts)
    ? NAMES.filter((n) => facts[n] === undefined)
    : [];
  const none = lost.length === NAMES.length;
  const text = none ? "" : report(facts, lost);
  const askAgain = () => {
    setBefore(facts);
    setAnswers({});
    setAsks((n) => n + 1);
  };

  function copy() {
    clearTimeout(timer.current);
    const done = () => {
      setCopied("done");
      timer.current = setTimeout(() => setCopied("no"), 1800);
    };
    // Select the text instead, ready for the keyboard.
    const failed = () => {
      if (shown.current) getSelection()?.selectAllChildren(shown.current);
      setCopied("failed");
    };
    try {
      navigator.clipboard.writeText(text).then(done, failed);
    } catch {
      failed();
    }
  }

  return (
    <>
      {inApp && (
        <>
          <p className="sub" style={{ margin: 0 }}>
            {SAYS.lead}
          </p>
          {text && (
            <div className="box rep" ref={shown}>
              {text}
            </div>
          )}
          {lost.length > 0 && (
            <div className="box">
              <Nothing
                line={none ? SAYS.allLost : SAYS.someLost}
                failed
                busy={!NAMES.every((name) => name in answers)}
                help={again("b-report-again", askAgain)}
              />
            </div>
          )}
          {copied === "failed" && (
            <p className="d w" role="alert">
              {SAYS.notCopied}
            </p>
          )}
        </>
      )}
      <div className="btns">
        {inApp && (
          <button
            type="button"
            className="btn p"
            id="b-copy"
            disabled={!text}
            onClick={copy}
          >
            {copied === "done" ? SAYS.copied : SAYS.copy}
          </button>
        )}
        <a className="btn" href={ISSUES_URL} target="_blank" rel="noopener">
          {SAYS.open}
        </a>
      </div>
    </>
  );
}
