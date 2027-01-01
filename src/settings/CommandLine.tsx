// The settings screen's row for the `cpersona` command in a terminal: what is wrong with
// the one a terminal finds now, and the app's own to add or remove. What only the user can
// do opens under the row. Only the desktop app can look, so a browser is offered nothing.
import { invoke } from "@tauri-apps/api/core";
import {
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Actions, type Press } from "../Actions";
import { ASKING, again, HelpButton } from "../Nothing";
import { inApp } from "../platform";
import { W } from "../words";
import { Panel, Row } from "./Row";
import {
  type Action,
  commandView,
  type Does,
  type Look,
} from "./terminalCommand";

const SAYS = W.settings.command;

/** Each ends with what a terminal finds then; a refusal carries it too, when known. */
export function ask(does: Does, at: string | null): Promise<Look> {
  switch (does) {
    case "look":
      return invoke<Look>("terminal_command");
    // With what the screen has, so another command that came since is not passed over.
    case "add":
      return invoke<Look>("terminal_command_add", { at });
    case "remove":
      return invoke<Look>("terminal_command_remove");
  }
}

/** What a terminal finds, where a refusal carries it: it can also be the system's own words. */
const lookOf = (e: unknown): Look | null =>
  typeof e === "object" && e !== null && "finds" in e ? (e as Look) : null;

/** The row and what is open under it; null in a browser. */
export function useCommandLine(): ReactNode {
  // undefined until the app has answered; null when it could not.
  const [look, setLook] = useState<Look | null | undefined>(undefined);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const live = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const run = useCallback((does: Does, at: string | null) => {
    setBusy(true);
    setFailed(false);
    const found = (now: Look) => {
      setLook(now);
      // What the open panel says is not known to hold any more.
      if (does !== "look" || !commandView(now).steps) setOpen(false);
    };
    ask(does, at)
      .then(
        (now) => live.current && found(now),
        (e: unknown) => {
          if (!live.current) return;
          const now = lookOf(e);
          if (now) found(now);
          else if (does === "look") setLook(null);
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

  if (!inApp) return null;
  if (look === null)
    return (
      <Row
        name={SAYS.name}
        line={busy ? ASKING : SAYS.lost}
        warn={!busy}
        key="command"
      >
        <HelpButton
          help={again("b-cmd-again", () => run("look", null))}
          busy={busy}
        />
      </Row>
    );
  if (!look) return <Row name={SAYS.name} line={ASKING} key="command" />;
  const { line, warn, main, more, steps } = commandView(look);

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

  const press = ({ label, id, does }: Action): Press =>
    does === "steps"
      ? { label, id, open, onPress: () => setOpen((o) => !o) }
      : { label, id, disabled: busy, onPress: () => run(does, look.at) };

  return (
    <Fragment key="command">
      <Row name={SAYS.name} line={line} warn={warn} failed={failed}>
        <Actions
          of={SAYS.name}
          main={main && press(main)}
          more={more.map(press)}
        />
      </Row>
      {steps && open && (
        <Panel>
          <p>{steps.text}</p>
          {steps.code && (
            <div className="code">
              <span className="f1 mono2">{steps.code}</span>
              <button
                type="button"
                className="btn"
                id="b-cmd-copy"
                onClick={() => steps.code && copy(steps.code)}
              >
                {copied ? SAYS.copied : SAYS.copy}
              </button>
            </div>
          )}
          <Actions
            of={SAYS.name}
            main={{
              ...press(steps.next),
              primary: steps.next.does === "add",
            }}
          />
        </Panel>
      )}
    </Fragment>
  );
}
