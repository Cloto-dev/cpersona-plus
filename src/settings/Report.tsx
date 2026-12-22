// The settings screen's "report" section: a summary of the app's state to read, copy
// and post by hand. Nothing is sent from here. The summary is what the desktop app
// knows of the computer, so a browser is offered only the page to report on.
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { AppStatus } from "../connections/apps";
import { inApp } from "../platform";
import type { Stores } from "../process/data";
import { ISSUES_URL } from "./appInfo";
import { type Computer, type Facts, report, type Setup } from "./summary";

/** Each fact is asked for by itself: one that is slow or cannot be had holds up no
 *  other. None of them counts as use of a CPersona service. */
const ASKS: (() => Promise<Facts>)[] = [
  () => getVersion().then((app) => ({ app })),
  () => invoke<Computer>("computer").then((computer) => ({ computer })),
  () => invoke<Stores>("services").then((stores) => ({ stores })),
  () => invoke<AppStatus[]>("connections_status").then((apps) => ({ apps })),
  () =>
    invoke<{ state: Setup }>("provision_state").then(({ state }) => ({
      setup: state,
    })),
];

type Copied = "no" | "done" | "failed";

export function Report() {
  const [facts, setFacts] = useState<Facts>({});
  const [copied, setCopied] = useState<Copied>("no");
  const shown = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (!inApp) return;
    let live = true;
    for (const ask of ASKS)
      ask().then(
        (fact) => live && setFacts((before) => ({ ...before, ...fact })),
        () => {},
      );
    return () => {
      live = false;
      clearTimeout(timer.current);
    };
  }, []);

  const text = report(facts);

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
            動作に問題がある場合は、状態の要約を作成し、内容を確認してから手動で送信できます。要約に記憶の本文やパス内のユーザー名は含まれません。
          </p>
          {text && (
            <div className="box rep" ref={shown}>
              {text}
            </div>
          )}
          {copied === "failed" && (
            <p className="d w" role="alert">
              コピーできませんでした。選択されている要約をキーボードでコピーしてください。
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
            {copied === "done" ? "コピーしました" : "要約をコピー"}
          </button>
        )}
        <a className="btn" href={ISSUES_URL} target="_blank" rel="noopener">
          報告ページを開く
        </a>
      </div>
    </>
  );
}
