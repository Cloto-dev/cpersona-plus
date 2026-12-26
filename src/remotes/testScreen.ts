// Draws a screen of the remote servers for the tests that fill it in and press its buttons,
// and the servers they are about.
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { vi } from "vitest";
import { blankPage, Part } from "../testPage";
import type { Remote } from "./api";

export const HOME: Remote = {
  id: "r_00000001",
  label: "Home",
  base_url: "https://home.example",
  mcp_url: "https://home.example/mcp",
  host: "home.example",
  host_in_script: null,
  auth: "oauth",
  issuer: "https://signin.example",
  client_id: "client-1",
  api: "v1",
  server_version: "2.7.0",
  signed_in: "yes",
  kept: "keychain",
  added_at: 1_798_000_000,
  checked_at: 1_798_000_000,
};
export const WORK: Remote = {
  ...HOME,
  id: "r_00000002",
  label: "Work",
  base_url: "https://work.example",
  mcp_url: "https://work.example/mcp",
  host: "work.example",
  auth: "token",
  issuer: null,
  client_id: null,
};

/** A promise that is settled by hand. */
export function byHand<T>() {
  let answer: (value: T) => void = () => {};
  let refuse: (error: unknown) => void = () => {};
  const promise = new Promise<T>((yes, no) => {
    answer = yes;
    refuse = no;
  });
  return { promise, answer, refuse };
}

const held = (part: Part, name: string): unknown => {
  const key = Object.keys(part).find((k) => k.startsWith(name));
  return key ? (part as unknown as Record<string, unknown>)[key] : undefined;
};
/** What React was given for an element of the page. */
export const given = (part: Part) =>
  (held(part, "__reactProps$") ?? {}) as Record<string, unknown>;

/** Whether `text` is in a value: a state, or what a component was given. */
function has(value: unknown, text: string, seen = new Set<unknown>()): boolean {
  if (typeof value === "string") return value.includes(text);
  if (!value || typeof value !== "object" || seen.has(value)) return false;
  // The page is looked through by itself.
  if (value instanceof Part || value instanceof EventTarget) return false;
  seen.add(value);
  return Object.entries(value).some(
    ([name, inner]) => name !== "_owner" && has(inner, text, seen),
  );
}

interface Fiber {
  memoizedState: { memoizedState: unknown; next: unknown } | null;
  memoizedProps: unknown;
  child: Fiber | null;
  sibling: Fiber | null;
}

/** Whether `text` is in what the drawn components hold. */
function isHeld(fiber: Fiber | null, text: string): boolean {
  return (
    !!fiber &&
    (has(fiber.memoizedState, text) ||
      has(fiber.memoizedProps, text) ||
      isHeld(fiber.child, text) ||
      isHeld(fiber.sibling, text))
  );
}

/** What stands for the page is taken away by `vi.unstubAllGlobals`. */
export async function drawScreen(screen: () => ReactNode) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { page, window } = blankPage();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", page);
  // What React asks of a list of choices.
  Object.defineProperty(Part.prototype, "options", {
    configurable: true,
    get(this: Part) {
      return this.children;
    },
  });
  const place = new Part("DIV", page);
  const root = createRoot(place as never);
  const draw = () => act(async () => root.render(screen()));
  await draw();
  const all = (is: (part: Part) => boolean, from = place): Part[] => [
    ...(is(from) ? [from] : []),
    ...from.children.flatMap((c) => all(is, c)),
  ];
  const at = (id: string) => {
    const found = place.find(
      (p) => p.id === id || p.attributes["data-k"] === id,
    );
    if (!found) throw new Error(`no ${id}`);
    return found;
  };
  const tell = (type: string, target: Part) =>
    act(async () => {
      const event = {
        type,
        target,
        button: 0,
        stopPropagation() {},
        preventDefault() {},
      };
      const heard = type === "click" ? place.listeners : place.hears[type];
      for (const hear of heard) hear(event);
    });
  const buttons = () => all((p) => p.nodeName === "BUTTON");
  return {
    draw,
    leave: () => act(async () => root.unmount()),
    at,
    all,
    has: (id: string) =>
      !!place.find((p) => p.id === id || p.attributes["data-k"] === id),
    text: () => place.textContent,
    /** Each button's id, with "*" for the primary one and "-" for one that waits. */
    ids: () =>
      buttons()
        .filter((p) => p.id)
        .map(
          (p) =>
            p.id +
            (/\bp\b/.test(p.attributes.class ?? "") ? "*" : "") +
            (p.attributes["aria-disabled"] ? "-" : ""),
        ),
    /** Presses a button. One that sends a form does so whether or not it waits, as the
     *  Enter key in a field does. */
    press: async (id: string) => {
      const button = at(id);
      if (button.attributes.type !== "submit") return tell("click", button);
      let form: Part | null = button;
      while (form && form.nodeName !== "FORM") form = form.parentNode;
      if (!form) throw new Error(`${id} is in no form`);
      return tell("submit", form);
    },
    /** Fills in a field, or chooses in a list. */
    fill: (id: string, value: string) => {
      const { onChange } = given(at(id)) as { onChange: (e: object) => void };
      return act(async () => onChange({ target: { value } }));
    },
    value: (id: string) => given(at(id)).value as unknown,
    /** Whether `text` is anywhere: in the page, in a field of it, or in what the components
     *  hold. */
    keeps: (text: string) =>
      all((p) => has({ ...p.attributes, own: p.own, ...values(p) }, text))
        .length > 0 ||
      isHeld(
        (held(place, "__reactContainer$") as { stateNode: { current: Fiber } })
          .stateNode.current,
        text,
      ),
    /** The windows gets the focus. */
    comeBack: () =>
      act(async () => void window.dispatchEvent(new Event("focus"))),
  };
}

const values = (part: Part) => {
  const { value, defaultValue } = part as unknown as Record<string, unknown>;
  return { value, defaultValue };
};
