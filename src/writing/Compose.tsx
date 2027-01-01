// The field over the memory list that a memory is written in. It is one line until it is
// used, and what was written stays in it when it is closed without saving.
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Choice } from "../history/parts";
import "../history/history.css";
import { Line } from "../icons";
import type { OpenRecord } from "../memoryPage/useMemoryPages";
import { usePassedFocus } from "../passFocus";
import { useReplaced } from "../update/useUpdate";
import { W } from "../words";
import type { Unwritten } from "./commands";
import { isReady, type Said } from "./useWriting";
import { useDraft, useWriter } from "./Writer";
import "./writing.css";

const WORDS = W.writing;

/** What failed, and why. A reason that has no words here is told as it came, in English. */
export function Failed({ what, why }: { what: string; why: Unwritten }) {
  return (
    <p className="wr-problem" role="alert">
      <span>{what}</span>
      <span>{WORDS[why.kind]}</span>
      {why.kind === "refused" && <span lang="en">{why.message}</span>}
    </p>
  );
}

/** What is said of the memory that was just saved. */
function says(
  { unlocked, shortened }: Extract<Said, { is: "saved" }>,
  elsewhere = false,
) {
  const but = [
    elsewhere && WORDS.savedElsewhere,
    unlocked && WORDS.savedUnlocked,
    shortened && WORDS.savedShortened,
  ].filter((text) => text !== false);
  return but.length ? but : [WORDS.saved];
}

export function Compose({ onOpen }: { onOpen: OpenRecord }) {
  const w = useDraft();
  const elsewhere = useWriter()?.elsewhere;
  const replaced = useReplaced();
  const [open, setOpen] = useState(false);
  const line = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLElement>(null);
  // The line has the keyboard back from the field, unless the user went on with it.
  const back = useRef(false);
  useLayoutEffect(() => {
    if (!open && back.current) line.current?.focus();
    back.current = false;
  }, [open]);
  const close = () => {
    const page = field.current?.ownerDocument;
    const on = page?.activeElement ?? null;
    back.current = !on || on === page?.body || !!field.current?.contains(on);
    setOpen(false);
  };
  // What was said of a memory is of the list as it was then.
  const seen = useRef(w?.seen);
  seen.current = w?.seen;
  useEffect(() => () => seen.current?.(), []);
  if (!w) return null;
  const begun = w.draft.text.trim();
  return (
    <>
      {open ? (
        <Field of={field} onLeave={close} onOpen={onOpen} />
      ) : (
        <button
          type="button"
          className={begun ? "box wr-line begun" : "box wr-line"}
          id="b-wr-open"
          ref={line}
          aria-disabled={replaced || undefined}
          title={replaced ? W.update.installing : undefined}
          onClick={() => replaced || setOpen(true)}
        >
          <Line d="M8 3v10M3 8h10" px={14} />
          <span>{begun || WORDS.placeholder}</span>
        </button>
      )}
      {/* It is there before it says something, or that is not read out. */}
      <span className="vh" role="status">
        {w.said?.is === "saved" && says(w.said, elsewhere).join(" ")}
      </span>
    </>
  );
}

function Field(props: {
  of: RefObject<HTMLElement | null>;
  onLeave: () => void;
  onOpen: OpenRecord;
}) {
  const w = useDraft();
  const replaced = useReplaced();
  const text = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const at = text.current;
    at?.focus();
    at?.setSelectionRange(at.value.length, at.value.length);
  }, []);
  if (!w) return null;
  const { draft, said, busy, write } = w;
  const leave = () => {
    // What is being saved can no longer be left unsaved.
    if (busy) return;
    if (said?.is !== "saved") w.seen();
    props.onLeave();
  };
  const save = async () => {
    const now = await w.save();
    if (now?.is === "saved") props.onLeave();
  };
  return (
    <section className="box wr-field" aria-label={WORDS.create} ref={props.of}>
      <textarea
        className="wr-text"
        id="wr-text"
        ref={text}
        rows={4}
        aria-label={WORDS.text}
        aria-keyshortcuts="Meta+Enter Control+Enter"
        placeholder={WORDS.placeholder}
        value={draft.text}
        readOnly={busy || replaced}
        onChange={(e) => write({ text: e.target.value })}
        onKeyDown={(e) => {
          // The keys that end a word being put in are not meant for the field.
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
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
            disabled={busy}
            onChange={(e) => write({ lock: e.target.checked })}
          />
          {WORDS.lock}
        </label>
        <div className="wr-btns">
          <button
            type="button"
            className="btn"
            id="b-wr-leave"
            aria-disabled={busy || undefined}
            onClick={leave}
          >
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
  const elsewhere = useWriter()?.elsewhere;
  const undo = usePassedFocus<HTMLButtonElement>();
  if (w?.said?.is !== "saved") return null;
  const { notUndone } = w.said;
  return (
    <div className={alone ? "box wr-note" : "wr-note"}>
      <p>
        <i className="hi-dot add" aria-hidden="true" />
        {says(w.said, elsewhere).map((text) => (
          <span key={text}>{text}</span>
        ))}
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
