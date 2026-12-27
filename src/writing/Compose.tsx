// The field over the memory list that a memory is written in. It is one line until it is
// used, and what was written stays in it when it is closed without saving.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Choice } from "../history/parts";
import "../history/history.css";
import { Line } from "../icons";
import type { OpenRecord } from "../memoryPage/useMemoryPages";
import { usePassedFocus } from "../passFocus";
import { W } from "../words";
import type { Unwritten } from "./commands";
import { isReady } from "./useWriting";
import { useDraft } from "./Writer";
import "./writing.css";

const WORDS = W.writing;

/** What failed, and why where the user can do something about it. */
export function Failed({ what, why }: { what: string; why: Unwritten }) {
  return (
    <p className="wr-problem" role="alert">
      <span title={why.kind === "old" ? undefined : why.message}>{what}</span>
      {why.kind !== "refused" && <span>{WORDS[why.kind]}</span>}
    </p>
  );
}

export function Compose({ onOpen }: { onOpen: OpenRecord }) {
  const w = useDraft();
  const [open, setOpen] = useState(false);
  const line = useRef<HTMLButtonElement>(null);
  const was = useRef(open);
  // The field takes the keyboard as it opens and hands it back to the line.
  useLayoutEffect(() => {
    if (was.current && !open) line.current?.focus();
    was.current = open;
  }, [open]);
  // What was said of a memory is of the list as it was then.
  const seen = useRef(w?.seen);
  seen.current = w?.seen;
  useEffect(() => () => seen.current?.(), []);
  if (!w) return null;
  if (!open)
    return (
      <button
        type="button"
        className={w.draft.text.trim() ? "box wr-line begun" : "box wr-line"}
        id="b-wr-open"
        ref={line}
        onClick={() => setOpen(true)}
      >
        <Line d="M8 3v10M3 8h10" px={14} />
        <span>{w.draft.text.trim() || WORDS.placeholder}</span>
      </button>
    );
  return <Field onLeave={() => setOpen(false)} onOpen={onOpen} />;
}

function Field(props: { onLeave: () => void; onOpen: OpenRecord }) {
  const w = useDraft();
  const text = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const at = text.current;
    at?.focus();
    at?.setSelectionRange(at.value.length, at.value.length);
  }, []);
  if (!w) return null;
  const { draft, said, busy, write } = w;
  const leave = () => {
    if (said?.is !== "saved") w.seen();
    props.onLeave();
  };
  const save = async () => {
    const now = await w.save();
    if (now?.is === "saved") props.onLeave();
  };
  return (
    <section className="box wr-field" aria-label={WORDS.create}>
      <textarea
        className="wr-text"
        id="wr-text"
        ref={text}
        rows={4}
        aria-label={WORDS.text}
        aria-keyshortcuts="Meta+Enter Control+Enter"
        placeholder={WORDS.placeholder}
        value={draft.text}
        readOnly={busy}
        onChange={(e) => write({ text: e.target.value })}
        onKeyDown={(e) => {
          // The keys that end a word being put in are not meant for the field.
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") leave();
          else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save();
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      />
      {said?.is === "same" && (
        <p className="wr-problem" role="alert">
          <span>{WORDS.same}</span>
          {said.id !== null && (
            <button
              type="button"
              className="lnk"
              id="b-wr-same"
              onClick={(e) => {
                const from = e.currentTarget;
                props.onOpen(said.id as number, () => from);
              }}
            >
              {WORDS.openSame}
            </button>
          )}
        </p>
      )}
      {said?.is === "failed" && (
        <Failed what={WORDS.failed.save} why={said.why} />
      )}
      <div className="wr-foot">
        <Choice
          id="wr-agent"
          name={WORDS.agent}
          value={draft.agent}
          options={w.agents.map((a) => ({ id: a, label: a, agent: a }))}
          onChoose={(agent) => write({ agent })}
        />
        <label className="wr-lock" title={WORDS.lockMeans}>
          <input
            type="checkbox"
            id="wr-lock"
            checked={draft.lock}
            onChange={(e) => write({ lock: e.target.checked })}
          />
          {WORDS.lock}
        </label>
        <div className="wr-btns">
          <button type="button" className="btn" id="b-wr-leave" onClick={leave}>
            {WORDS.leave}
          </button>
          <button
            type="button"
            className="btn p"
            id="b-wr-save"
            disabled={!isReady(draft)}
            aria-disabled={busy || undefined}
            onClick={save}
          >
            {busy ? WORDS.saving : WORDS.save}
          </button>
        </div>
      </div>
    </section>
  );
}

/** What is said of the memory that was just made, with the way back from it. */
export function Saved({ alone }: { alone?: boolean }) {
  const w = useDraft();
  const undo = usePassedFocus<HTMLButtonElement>();
  if (w?.said?.is !== "saved") return null;
  const { unlocked, shortened, notUndone } = w.said;
  return (
    <div className={alone ? "box wr-note" : "wr-note"}>
      <p role="status">
        <i className="hi-dot add" aria-hidden="true" />
        {!unlocked && !shortened && <span>{WORDS.saved}</span>}
        {unlocked && <span>{WORDS.savedUnlocked}</span>}
        {shortened && <span>{WORDS.savedShortened}</span>}
        <button
          type="button"
          className="lnk"
          id="b-wr-undo"
          ref={undo}
          aria-disabled={w.busy || undefined}
          onClick={w.undo}
        >
          {WORDS.undo}
        </button>
      </p>
      {notUndone && <Failed what={WORDS.failed.undo} why={notUndone} />}
    </div>
  );
}
