// Who works a screen by the keyboard is at the button last pressed. Where the answer takes
// that button away, the browser sets the keyboard back to the start of the page, and the
// user has to go through all of it again. So what goes hands the keyboard on: to what came
// in its place, or else to what it was in.
import { type RefObject, useLayoutEffect, useRef } from "react";

/** The main pane that is `e` or is in it. */
export function mainIn(e: Element): Element | undefined {
  if (e.tagName === "MAIN") return e;
  for (const child of e.children) {
    const main = mainIn(child);
    if (main) return main;
  }
}

/** Gives the keyboard to an element, also to one that is not a thing to press. */
export function focusOn(to: HTMLElement) {
  if (to.tabIndex < 0) {
    // Nothing is drawn around it then, as with a panel that opens.
    to.tabIndex = -1;
    to.style.outline = "none";
  }
  to.focus({ preventScroll: true });
}

/** With `back`, what is in it hands the keyboard on too, and it goes to the first of `back`
 *  that can have it, before any other. */
function handOn(from: HTMLElement, back?: (Element | null | undefined)[]) {
  const page = from.ownerDocument;
  const at = page.activeElement;
  if (back ? !from.contains(at) : at !== from) return;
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
    // It did not go, as in a development build, which runs each effect twice.
    if (from.isConnected) return;
    // Something was given the keyboard already.
    if (now && now !== page.body && !from.contains(now)) return;
    const place = places.find(({ parent }) => parent.isConnected);
    if (!place) return;
    const there = [...place.parent.children];
    // Another screen can come with another side list, which stands before its main pane.
    const came = there.map(mainIn).find((e) => e) ?? there[place.at];
    const to = (back?.find(
      (e) => e?.isConnected && !(e as HTMLButtonElement).disabled,
    ) ??
      page.getElementById(from.id) ??
      // Not another button: a second press would do another thing.
      (came && came.tagName !== "BUTTON" ? came : place.parent)) as HTMLElement;
    focusOn(to);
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

/** The ref for a panel that takes the keyboard as it opens under the row it belongs to.
 *  When it goes with the keyboard in it, that goes back to what had it, or to the row where
 *  this is gone or cannot be pressed. */
export function useLentFocus<T extends HTMLElement>(
  takes: boolean | undefined,
): RefObject<T | null> {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel || !takes) return;
    const page = panel.ownerDocument;
    const had = page.activeElement === page.body ? null : page.activeElement;
    const beside = [...(panel.parentElement?.children ?? [])];
    const row = beside[beside.indexOf(panel) - 1];
    panel.focus();
    return () => handOn(panel, [had, row]);
  }, [takes]);
  return ref;
}
