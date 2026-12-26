// The buttons at the end of a row: the one that is wanted most, and a menu of the others,
// so that a row's text keeps its width however much can be done with it.
import { useEffect, useId, useRef, useState } from "react";
import { usePassedFocus } from "./passFocus";
import { W } from "./words";

export interface Press {
  id: string;
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
  /** Whether what the button opens under the row is open, where it opens something. */
  open?: boolean;
}

/** `of` is the row's name, which tells its menu from the others' for a screen reader. */
export function Actions({
  of,
  main,
  more = [],
  onMenu,
}: {
  of: string;
  main: Press | null;
  more?: Press[];
  /** The menu opens. */
  onMenu?: () => void;
}) {
  return (
    <div className="acts">
      {main && <Main {...main} key={main.id} />}
      {more.length > 0 && <Menu of={of} items={more} onOpen={onMenu} />}
    </div>
  );
}

/** It can go with its own press, as it has another take its place or leads elsewhere. */
function Main(props: Press) {
  return (
    <button
      ref={usePassedFocus<HTMLButtonElement>()}
      type="button"
      className={props.primary ? "btn p" : "btn"}
      id={props.id}
      disabled={props.disabled}
      aria-expanded={props.open}
      onClick={props.onPress}
    >
      {props.label}
    </button>
  );
}

function Menu({
  of,
  items,
  onOpen,
}: {
  of: string;
  items: Press[];
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  // What the row can do changes with its state, and an open menu would then have another
  // item where the user is about to press. One that comes after the others moves none.
  const now = items.map((m) => m.id).join();
  const [shown, setShown] = useState(now);
  if (shown !== now) {
    setShown(now);
    if (!now.startsWith(`${shown},`)) setOpen(false);
  }
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  // What was picked can leave nothing to pick, and the menu then goes with its button.
  const opener = usePassedFocus<HTMLButtonElement>();
  const list = useRef<HTMLDivElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `opener` is a ref
  useEffect(() => {
    if (!open) return;
    step(list.current, 1);
    const away = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", away);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("focusin", away);
      // The item that had the keyboard is gone with the menu.
      if (document.activeElement === document.body) opener.current?.focus();
    };
  }, [open]);

  // The last row's menu can reach under the window's end, also with an item that comes later.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `now` is what the menu holds
  useEffect(() => {
    if (open) list.current?.scrollIntoView?.({ block: "nearest" });
  }, [open, now]);

  const close = () => {
    setOpen(false);
    opener.current?.focus?.();
  };

  return (
    <div className="more" ref={box}>
      <button
        type="button"
        className="btn dots"
        id={`${items[0].id}-more`}
        ref={opener}
        aria-label={W.shell.moreOf(of)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          if (!open) onOpen?.();
          setOpen(!open);
        }}
      >
        …
      </button>
      {open && (
        <div
          className="mlist"
          role="menu"
          id={id}
          ref={list}
          aria-label={W.shell.moreOf(of)}
          onKeyDown={(e) => {
            if (e.key === "Escape") close();
            else if (e.key === "ArrowDown") step(list.current, 1);
            else if (e.key === "ArrowUp") step(list.current, -1);
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          {items.map((m) => (
            <button
              type="button"
              role="menuitem"
              id={m.id}
              key={m.id}
              disabled={m.disabled}
              aria-expanded={m.open}
              onClick={() => {
                close();
                m.onPress();
              }}
            >
              {m.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Has the next item that can be pressed take the keyboard, around the ends. */
export function step(list: HTMLElement | null, by: 1 | -1) {
  const items = [
    ...(list?.querySelectorAll?.<HTMLElement>("button:not(:disabled)") ?? []),
  ];
  if (!items.length) return;
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next = at < 0 ? (by > 0 ? 0 : items.length - 1) : at + by;
  items[(next + items.length) % items.length].focus();
}
