// The box of the settings screen's "general" section for the `cpersona` command in a
// terminal: which one a terminal finds now, and the app's own to add or remove. Only the
// desktop app can look, so a browser is offered nothing.
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { inApp } from "../platform";
import { commandView, type Does, type Look } from "./terminalCommand";

/** Each ends with what a terminal finds then; a refusal carries it too, when known. */
export function ask(does: Does, at: string | null): Promise<Look> {
  switch (does) {
    case "look":
      return invoke<Look>("terminal_command");
    // With what the screen showed, so another command that came since is not passed over.
    case "add":
      return invoke<Look>("terminal_command_add", { at });
    case "remove":
      return invoke<Look>("terminal_command_remove");
  }
}

export function CommandLine() {
  // undefined until the app has answered; null when it could not.
  const [look, setLook] = useState<Look | null | undefined>(undefined);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const live = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const run = useCallback((does: Does, at: string | null) => {
    setBusy(true);
    setFailed(false);
    ask(does, at)
      .then(
        (now) => live.current && setLook(now),
        (now: Look | null) => {
          if (!live.current) return;
          setLook((before) => now ?? (does === "look" ? null : before));
          setFailed(does !== "look");
        },
      )
      .finally(() => live.current && setBusy(false));
  }, []);

  useEffect(() => {
    live.current = true;
    if (inApp) run("look", null);
    return () => {
      live.current = false;
      clearTimeout(timer.current);
    };
  }, [run]);

  if (!inApp || look === null) return null;
  const view = look && commandView(look);

  function copy(text: string) {
    clearTimeout(timer.current);
    navigator.clipboard.writeText(text).then(
      () => {
        setCopied(true);
        timer.current = setTimeout(() => setCopied(false), 1800);
      },
      // The text is on the screen to select.
      () => {},
    );
  }

  return (
    <div className="box" id="cmdline">
      <div className="srow">
        <div className="f1">
          <div>ターミナルのcpersonaコマンド</div>
          <div className="d">
            {view ? view.sentences.join("") : "確認しています…"}
          </div>
          {failed && (
            <div className="d w" role="alert">
              設定を変更できませんでした。
            </div>
          )}
        </div>
        {view && (
          <div className="btns">
            {view.actions.map((a) => (
              <button
                type="button"
                className="btn"
                id={a.id}
                key={a.id}
                disabled={busy || a.disabled}
                onClick={() => run(a.does, look.at)}
              >
                {a.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {view?.code && (
        <div className="srow">
          <div className="f1 mono2">{view.code}</div>
          <button
            type="button"
            className="btn"
            id="b-cmd-copy"
            onClick={() => view.code && copy(view.code)}
          >
            {copied ? "コピーしました" : "コピー"}
          </button>
        </div>
      )}
    </div>
  );
}
