// The memory the user is writing, and what became of the last one. It lives with the app and
// not with the screen that shows it, so a draft is there again after the screen was left.
import { useEffect, useRef, useState } from "react";
import { onReload } from "../lang";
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
      /** Where it was saved, and what. */
      store: string;
      of: Draft;
      /** The lock was asked for and is not there. */
      unlocked: boolean;
      /** Another store was shown by the time it was saved, so no list came to have it. */
      elsewhere?: boolean;
      /** Why it could not be taken back, when that was tried. It can be tried again. */
      notUndone?: Unwritten;
    })
  | Extract<Made, { is: "same" }>
  | { is: "failed"; why: Unwritten };

export const hasText = ({ text }: Draft) => text.trim() !== "";
export const isReady = (draft: Draft) => hasText(draft) && draft.agent !== "";

const NOTHING: Draft = { text: "", agent: "", lock: false };
const KEY = "cpp-draft";

/** What was being written when the window was loaded again, as for another language. */
function left(): Draft {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    sessionStorage.removeItem(KEY);
    if (typeof kept?.text === "string") return { ...NOTHING, ...kept };
  } catch {
    // A page can be refused all storage.
  }
  return NOTHING;
}

/** `store` is this computer's that is shown, and `agents` those it has memories of. `written`
 * is called whenever the store can have changed. */
export function useWriting(
  store: string,
  agents: readonly string[],
  written: () => void,
) {
  const [kept, setKept] = useState(left);
  const [said, setSaid] = useState<Said | null>(null);
  const [busy, setBusy] = useState(false);
  // Two presses can come before the screen is drawn again.
  const working = useRef(false);
  // The store can become another one while a memory is saved.
  const shown = useRef(store);
  shown.current = store;

  const draft = {
    ...kept,
    agent: agents.includes(kept.agent) ? kept.agent : (agents[0] ?? ""),
  };

  // Not each time the window goes: a system can write this storage to its disk.
  useEffect(
    () =>
      onReload(() => {
        try {
          if (hasText(kept)) sessionStorage.setItem(KEY, JSON.stringify(kept));
        } catch {
          // It is lost then.
        }
      }),
    [kept],
  );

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
    /** What is being saved stays as it is. */
    write(change: Partial<Draft>) {
      if (working.current) return;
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
          // Nowhere else is the end of a text that was over the limit.
          if (!made.shortened) setKept({ ...NOTHING, agent: draft.agent });
          written();
          const unlocked = draft.lock && !made.locked;
          const saved = { ...made, store, of: draft, unlocked };
          return shown.current === store
            ? saved
            : { ...saved, elsewhere: true };
        } catch (error) {
          return { is: "failed", why: asUnwritten(error) };
        }
      }),

    /** Takes back the memory that was just saved, and has what was written be written on. */
    undo: () =>
      alone(async () => {
        if (said?.is !== "saved") return said;
        try {
          await takeBack(said.store, said.of.agent, said.id);
          // Nothing was begun since, as writing takes away what was said.
          setKept(said.of);
          return null;
        } catch (error) {
          return { ...said, notUndone: asUnwritten(error) };
        } finally {
          // It can have been unlocked and still be there.
          written();
        }
      }),
  };
}
