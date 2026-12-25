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

type Copied = "no" | "done" | "failed";

export function Report() {
  const [facts, setFacts] = useState<Facts>({});
  // Counts the times the facts were asked for from the start.
  const [asks, setAsks] = useState(0);
  const [copied, setCopied] = useState<Copied>("no");
  const shown = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `asks` counts the retries
  useEffect(() => {
    if (!inApp) return;
    setFacts({});
    const end = followFacts(ASKS, setFacts, window);
    return () => {
      end();
      clearTimeout(timer.current);
    };
  }, [asks]);

  const text = report(facts);
  // Each fact is told of once it was asked for, also when it could not be had.
  const none = !text && Object.keys(ASKS).every((name) => name in facts);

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
            自動では送信されず、記憶の本文とユーザー名は含まれません
          </p>
          {text && (
            <div className="box rep" ref={shown}>
              {text}
            </div>
          )}
          {none && (
            <div className="box">
              <Nothing
                line="要約の作成に必要な情報の取得に失敗しました"
                failed
                help={again("b-report-again", () => setAsks((n) => n + 1))}
              />
            </div>
          )}
          {copied === "failed" && (
            <p className="d w" role="alert">
              コピーに失敗したため、⌘CまたはCtrl+Cでコピーしてください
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
            {copied === "done" ? "コピー済み" : "要約をコピー"}
          </button>
        )}
        <a className="btn" href={ISSUES_URL} target="_blank" rel="noopener">
          報告ページを開く
        </a>
      </div>
    </>
  );
}
