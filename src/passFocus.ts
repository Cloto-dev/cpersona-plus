// Who works a screen by the keyboard is at the button last pressed. Where the answer takes
// that button away, the browser sets the keyboard back to the start of the page, and the
// user has to go through all of it again. So what goes hands the keyboard on: to what came
// in its place, or else to what it was in.
import { type RefObject, useLayoutEffect, useRef } from "react";

function handOn(from: HTMLElement) {
  const page = from.ownerDocument;
  if (page.activeElement !== from) return;
  // Where it stood, and all it was in.
  const places: { parent: Element; at: number }[] = [];
  for (let e: Element = from; e.parentElement; e = e.parentElement)
    places.push({
      parent: e.parentElement,
      at: [...e.parentElement.children].indexOf(e),
    });
  // Once React has put in what comes.
  queueMicrotask(() => {
    const now = page.activeElement;
    // Something was given the keyboard already.
    if (now && now !== page.body && now !== from) return;
    const place = places.find(({ parent }) => parent.isConnected);
    if (!place) return;
    const there = [...place.parent.children];
    // Another screen can come with another side list, which stands before its main pane.
    const came = there.find((e) => e.tagName === "MAIN") ?? there[place.at];
    const to = (page.getElementById(from.id) ??
      // Not another button: a second press would do another thing.
      (came && came.tagName !== "BUTTON" ? came : place.parent)) as HTMLElement;
    if (to.tabIndex < 0) {
      // Not a thing to press, so nothing is drawn around it, as with a panel that opens.
      to.tabIndex = -1;
      to.style.outline = "none";
    }
    to.focus({ preventScroll: true });
  });
}

/** The ref for an element that can have the keyboard and be taken away with it. */
export function usePassedFocus<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    return () => {
      if (element) handOn(element);
    };
  }, []);
  return ref;
}
