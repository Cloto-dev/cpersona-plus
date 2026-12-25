// A screen, and over it the pages of the memories, or of the episode, opened from it. What
// is under a page stays as it is: it keeps its size and is only not seen, so a scroller
// keeps its place and a canvas its picture, and nothing is read or drawn again when the
// page goes.
import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { focusOn, mainIn } from "../passFocus";
import type { MemoryScreen } from "../screens";
import { MemoryPage } from "./MemoryPage";
import type { MemoryPages as Pages } from "./useMemoryPages";
import { WORDS } from "./words";
import "./memoryPage.css";

export function MemoryPages(props: {
  of: Pages;
  /** Whether the store can be read; the pages wait until it can. */
  ready: boolean;
  screen: MemoryScreen;
  /** Whether the screen lists the results of a search. */
  searched: boolean;
  /** Something over the page takes the Escape key. */
  escapes: boolean;
  onGraph: (id: number) => void;
  children: ReactNode;
}) {
  const { origin, back, leave, next } = props.of;
  const pages = props.ready ? props.of.pages : [];
  const { screen } = props;
  const from =
    screen === "list" || screen === "episodes"
      ? props.searched
        ? "search"
        : screen
      : screen === "network"
        ? screen
        : "overview";
  const layers = useRef<HTMLDivElement>(null);

  // Back from a page: the keyboard goes to the row it was opened from.
  useLayoutEffect(() => {
    if (!origin) return;
    const row = origin();
    const shown = [...(layers.current?.children ?? [])].pop();
    const to = row?.isConnected ? row : shown && mainIn(shown);
    if (to) focusOn(to as HTMLElement);
  }, [origin]);

  const leaves = pages.length > 0 && !props.escapes;
  useEffect(() => {
    if (!leaves) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      e.preventDefault();
      leave();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [leaves, leave]);

  return (
    <div className="layers" ref={layers}>
      <div className="layer" inert={pages.length > 0}>
        {props.children}
      </div>
      {pages.map(({ kind, id, n }, i) => (
        <div className="layer" key={n} inert={i < pages.length - 1}>
          <MemoryPage
            kind={kind}
            id={id}
            depth={i}
            screen={WORDS.to[from]}
            onPrevious={back}
            onLeave={leave}
            onOpen={next}
            onGraph={props.onGraph}
          />
        </div>
      ))}
    </div>
  );
}
