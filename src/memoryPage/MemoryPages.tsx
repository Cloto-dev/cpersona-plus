// A screen, and over it the pages of the memories, or of the episode, opened from it. What
// is under a page stays as it is: it keeps its size and is only not seen, so a scroller
// keeps its place and a canvas its picture, and nothing is read or drawn again when the
// page goes.
import {
  type MouseEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { focusOn, mainIn } from "../passFocus";
import type { MemoryScreen } from "../screens";
import { W } from "../words";
import { MemoryPage } from "./MemoryPage";
import type { MemoryPages as Pages } from "./useMemoryPages";
import "./memoryPage.css";

/** The longest between the two presses of a double click as systems have it, in
 * milliseconds. */
const TWICE = 500;

/** Of a screen and the pages over it, what is over the rest. */
const topOf = (layers: Element | null) => [...(layers?.children ?? [])].pop();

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
    const shown = topOf(layers.current);
    const to = row?.isConnected ? row : shown && mainIn(shown);
    if (to) focusOn(to as HTMLElement);
  }, [origin]);

  // The search bar takes the keyboard, and gives it to nothing as it closes. A page has it
  // back, to be read on with: what had it there, or else what scrolls.
  const { escapes } = props;
  const had = useRef<Element | null>(null);
  const open = pages.length > 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only as the bar opens and closes
  useLayoutEffect(() => {
    const on = document.activeElement;
    if (escapes) {
      had.current = on;
      return;
    }
    // The user can have gone on to something else with it.
    const free =
      !on ||
      on === document.body ||
      document.getElementById("fs")?.contains(on);
    const page = open && free && topOf(layers.current);
    if (!page) return;
    const to = page.contains(had.current) ? had.current : mainIn(page);
    if (to) focusOn(to as HTMLElement);
  }, [escapes]);

  const leaves = open && !escapes;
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

  // One press goes one step. The second press of a double click comes when the first has
  // already put something else under the pointer, and is not meant for that.
  const top = pages[pages.length - 1]?.n ?? null;
  const pressed = useRef({ top, at: 0 });
  const late = (e: MouseEvent) => {
    if (e.detail > 1) return pressed.current.top !== top;
    pressed.current = { top, at: e.timeStamp };
    return false;
  };

  return (
    <div
      className="layers"
      ref={layers}
      onPointerDownCapture={(e) => {
        // The graph takes this one, which does not say that it is a second.
        const { current: last } = pressed;
        if (last.top !== top && e.timeStamp - last.at < TWICE)
          e.stopPropagation();
      }}
      onMouseDownCapture={(e) => {
        // Nor does it select a word there.
        if (late(e)) e.preventDefault();
      }}
      onClickCapture={(e) => {
        if (late(e)) e.stopPropagation();
      }}
    >
      <div className="layer" inert={open}>
        {props.children}
      </div>
      {pages.map(({ kind, id, n }, i) => (
        <div className="layer" key={n} inert={i < pages.length - 1}>
          <MemoryPage
            kind={kind}
            id={id}
            depth={i}
            screen={W.memory.page.to[from]}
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
