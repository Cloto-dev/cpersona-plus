// The memory the user is writing, and what became of the last one. It lives with the app and
// not with the screen that shows it, so a draft is there again after the screen was left.
import { useRef, useState } from "react";
import {
  asUnwritten,
  type Made,
  make,
  takeBack,
  type Unwritten,
} from "./commands";

export interface Draft {
  text: string;
  agent: string;
  lock: boolean;
}

/** What is said of the last thing that was asked. */
export type Said =
  | (Extract<Made, { is: "saved" }> & {
      agent: string;
      /** The lock was asked for and is not there. */
      unlocked: boolean;
      /** Why it could not be taken back, when that was tried. It can be tried again. */
      notUndone?: Unwritten;
    })
  | Extract<Made, { is: "same" }>
  | { is: "failed"; why: Unwritten };

export const isReady = (draft: Draft) =>
  draft.text.trim() !== "" && draft.agent !== "";

/** `store` is this computer's that is shown, and `agents` those it has memories of. `written`
 * is called whenever the store has changed. */
export function useWriting(
  store: string,
  agents: readonly string[],
  written: () => void,
) {
  const [kept, setKept] = useState<Draft>({ text: "", agent: "", lock: false });
  const [said, setSaid] = useState<Said | null>(null);
  const [busy, setBusy] = useState(false);
  // Two presses can come before the screen is drawn again.
  const working = useRef(false);

  const draft = {
    ...kept,
    agent: agents.includes(kept.agent) ? kept.agent : (agents[0] ?? ""),
  };

  /** Gives what is said then, and nothing where something else is being done. */
  async function alone(work: () => Promise<Said | null>) {
    if (working.current) return null;
    working.current = true;
    setBusy(true);
    const now = await work();
    setSaid(now);
    working.current = false;
    setBusy(false);
    return now;
  }

  return {
    draft,
    said,
    busy,
    write(change: Partial<Draft>) {
      setKept({ ...draft, ...change });
      setSaid(null);
    },
    /** Takes away what was said, once it was seen. */
    seen: () => setSaid(null),

    save: () =>
      alone(async () => {
        if (!isReady(draft)) return null;
        try {
          const made = await make(store, draft.agent, draft.text, draft.lock);
          if (made.is === "same") return made;
          // What was written meanwhile is not what was saved.
          setKept((now) =>
            now.text === draft.text
              ? { text: "", agent: draft.agent, lock: false }
              : now,
          );
          written();
          return {
            ...made,
            agent: draft.agent,
            unlocked: draft.lock && !made.locked,
          };
        } catch (error) {
          return { is: "failed", why: asUnwritten(error) };
        }
      }),

    /** Takes back the memory that was just saved. */
    undo: () =>
      alone(async () => {
        if (said?.is !== "saved") return said;
        try {
          await takeBack(store, said.agent, said.id);
          written();
          return null;
        } catch (error) {
          return { ...said, notUndone: asUnwritten(error) };
        }
      }),
  };
}
