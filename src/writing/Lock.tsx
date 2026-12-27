// A memory's lock as its row in a list and its page show it: a button where it can be
// turned, and otherwise a mark on the memory that has one.
import { LockIcon } from "../icons";
import { W } from "../words";
import { Failed } from "./Compose";
import type { useLock } from "./useLock";
import "./writing.css";

const WORDS = W.writing;
type Its = ReturnType<typeof useLock>;

export function LockButton(props: {
  id: string;
  className: string;
  of: Its;
  /** The id of what tells which memory it is, where there are several. */
  about?: string;
}) {
  const { locked, turn } = props.of;
  const does = locked ? WORDS.unlock : WORDS.lock;
  return (
    <button
      type="button"
      className={locked ? `${props.className} on` : props.className}
      id={props.id}
      aria-label={does}
      aria-describedby={props.about}
      title={does}
      onClick={turn}
    >
      <LockIcon open={!locked} />
    </button>
  );
}

/** What stands for the button where nothing can be written. */
export const LockMark = ({ of }: { of: Its }) =>
  of.locked ? (
    <span
      className="wr-rowlock on"
      role="img"
      aria-label={W.memory.page.locked}
      title={W.memory.page.locked}
    >
      <LockIcon />
    </span>
  ) : null;

export const LockFailed = ({ of: { failed } }: { of: Its }) =>
  failed && (
    <Failed
      what={failed.to ? WORDS.failed.lock : WORDS.failed.unlock}
      why={failed.why}
    />
  );
