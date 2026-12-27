// Whether the screens can write to the store that is shown, and what is being written to it.
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { inApp } from "../platform";
import { tellDraft } from "../update/commands";
import { hasText, useWriting } from "./useWriting";

/** What every row of a list looks at, and so changes only as the store does. */
interface Writer {
  store: string;
  /** Counts the memories made and taken back here. */
  wrote: number;
  /** The memory that was just made, for as long as that is said. */
  saved: number | null;
}
type Writing = ReturnType<typeof useWriting> & { agents: readonly string[] };
interface LostDraft {
  text: string;
  clear: () => void;
}

const WriterOf = createContext<Writer | null>(null);
const WritingOf = createContext<Writing | null>(null);
const LostDraftOf = createContext<LostDraft | null>(null);

/** Null where nothing can be written: in a browser, to a server, or without a store. */
export const useWriter = () => useContext(WriterOf);
/** The memory the user is writing. */
export const useDraft = () => useContext(WritingOf);
/** One that was begun and that no screen shows now, as nothing can be written. */
export const useLostDraft = () => useContext(LostDraftOf);

/** What is written is kept here while the screens come and go. */
export function WriterProvider(props: {
  /** Null where nothing can be written. */
  store: string | null;
  /** The agents the store has memories of. */
  agents: readonly string[];
  /** The store has a memory more or less. */
  onWritten: () => void;
  children: ReactNode;
}) {
  const { store, agents } = props;
  const [wrote, setWrote] = useState(0);
  const writing = useWriting(store ?? "", agents, () => {
    setWrote((n) => n + 1);
    props.onWritten();
  });
  // An update of the app would lose the text. What a page that was here before had said of its
  // own holds until this one says it.
  const begun = hasText(writing.draft);
  useEffect(() => {
    if (inApp) tellDraft(begun);
  }, [begun]);
  const saved =
    writing.said?.is === "saved" && writing.said.store === store
      ? writing.said.id
      : null;
  const writer = useMemo(
    () => (store === null ? null : { store, wrote, saved }),
    [store, wrote, saved],
  );
  const lost =
    begun && store === null
      ? {
          text: writing.draft.text,
          clear: () => writing.write({ text: "" }),
        }
      : null;
  return (
    <WriterOf.Provider value={writer}>
      <WritingOf.Provider value={writer && { ...writing, agents }}>
        <LostDraftOf.Provider value={lost}>
          {props.children}
        </LostDraftOf.Provider>
      </WritingOf.Provider>
    </WriterOf.Provider>
  );
}
