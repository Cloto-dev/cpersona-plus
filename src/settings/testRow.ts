// Draws a row of the settings for the tests that press its buttons.
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { vi } from "vitest";
import { blankPage, Part } from "../testPage";

/** What React was given for an element of the page. */
function given(part: Part): Record<string, unknown> {
  const key = Object.keys(part).find((k) => k.startsWith("__reactProps$"));
  return key ? (part as unknown as Record<string, never>)[key] : {};
}

const Shown = ({ useRow }: { useRow: () => ReactNode }) => useRow();

/** `useRow` gives the row; what stands for the page is taken away by `vi.unstubAllGlobals`. */
export async function drawRow(useRow: () => ReactNode) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { page, window } = blankPage();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", page);
  const place = new Part("DIV", page);
  const root = createRoot(place as never);
  const draw = () =>
    act(async () => root.render(createElement(Shown, { useRow })));
  await draw();
  const all = (is: (part: Part) => boolean, from = place): Part[] => [
    ...(is(from) ? [from] : []),
    ...from.children.flatMap((c) => all(is, c)),
  ];
  return {
    text: () => place.textContent,
    at: (id: string) => place.find((p) => p.id === id),
    /** Whether what the button opens is said to be open. */
    expanded: (id: string) =>
      place.find((p) => p.id === id)?.attributes["aria-expanded"],
    /** Whether a switch is on. */
    on: (id: string) =>
      given(place.find((p) => p.id === id) as Part)["aria-checked"],
    /** The text of what has the keyboard; null when nothing was given it, or it was taken
     *  away with what had it. */
    focused: () => {
      const { activeElement: on } = page as { activeElement?: Part };
      return on?.isConnected ? on.textContent : null;
    },
    /** The buttons' ids in order, with "-" for one that cannot be pressed. */
    ids: () =>
      all((p) => p.nodeName === "BUTTON").map(
        (p) =>
          p.id + (given(p).disabled || given(p)["aria-disabled"] ? "-" : ""),
      ),
    /** What is said as a problem, and whether it is announced. */
    warned: () =>
      all((p) => /\bd w\b/.test(String(given(p).className))).map((p) => ({
        said: p.textContent,
        alert: given(p).role === "alert",
      })),
    /** `byKey`: from the keyboard, which is then at the button. */
    press: (id: string, byKey = false) =>
      act(async () => {
        const target = place.find((p) => p.id === id);
        if (!target) throw new Error(`no ${id}`);
        if (byKey) target.focus();
        const click = {
          type: "click",
          target,
          button: 0,
          stopPropagation() {},
          preventDefault() {},
        };
        for (const hear of place.listeners) hear(click);
      }),
    draw,
    leave: () => act(async () => root.unmount()),
  };
}
