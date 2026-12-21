// The app's one store of agent marks: what the profile screen sets, and what every
// mark in the app (the lists, the graph view's points and cards) draws. Kept in the
// app's own web storage under "cpp-agent-icons", on this computer only; never sent
// anywhere. A change is announced on the document as a "cpp-icons" event.
import {
  type AgentIcon,
  iconFor,
  PICTURE_SIDE,
  paintInside,
  pictureProblem,
  readIcons,
  withIcon,
  writeIcons,
} from "./agentIcons";

const KEY = "cpp-agent-icons";
const EVENT = "cpp-icons";

let map: Map<string, AgentIcon> | null = null;
let version = 0;

function load(): Map<string, AgentIcon> {
  if (!map) {
    try {
      map = readIcons(localStorage.getItem(KEY));
    } catch {
      map = new Map();
    }
  }
  return map;
}

function changed(agent: string | null) {
  version++;
  document.dispatchEvent(new CustomEvent(EVENT, { detail: agent }));
}

export function getIcon(agent: string): AgentIcon {
  return iconFor(load(), agent);
}

export function setIcon(agent: string, icon: AgentIcon) {
  map = withIcon(load(), agent, icon);
  try {
    localStorage.setItem(KEY, writeIcons(map));
  } catch {
    // The storage is full: the choice is kept until the app closes.
  }
  changed(agent);
}

/** Counts the changes, so a view can tell it must draw its marks again. */
export function iconsVersion(): number {
  return version;
}

export function onIcons(listener: () => void): () => void {
  document.addEventListener(EVENT, listener);
  return () => document.removeEventListener(EVENT, listener);
}

const pictures = new Map<string, { img: HTMLImageElement; ready: boolean }>();

/** A stored picture, once it has loaded; its loading is announced as a change. */
export function iconImage(src: string): HTMLImageElement | null {
  let e = pictures.get(src);
  if (!e) {
    const entry = { img: new Image(), ready: false };
    entry.img.onload = () => {
      entry.ready = true;
      changed(null);
    };
    entry.img.src = src;
    pictures.set(src, entry);
    e = entry;
  }
  return e.ready ? e.img : null;
}

/** The inside of `agent`'s mark, as the store has it (or as `icon` names it). */
export function paintIcon(
  x: CanvasRenderingContext2D,
  R: number,
  agent: string,
  ink: string,
  icon: AgentIcon = getIcon(agent),
) {
  paintInside(
    x,
    R,
    agent,
    ink,
    icon,
    icon.kind === "img" ? iconImage(icon.src) : null,
  );
}

/** A picture file as the square PNG a mark keeps; fails with "type", "size" or "read". */
export function pictureFromFile(f: File): Promise<string> {
  const problem = pictureProblem(f);
  if (problem) return Promise.reject(new Error(problem));
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = c.height = PICTURE_SIDE;
        const x = c.getContext("2d");
        if (!x) throw new Error("read");
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        x.imageSmoothingQuality = "high";
        x.drawImage(
          img,
          (img.naturalWidth - side) / 2,
          (img.naturalHeight - side) / 2,
          side,
          side,
          0,
          0,
          PICTURE_SIDE,
          PICTURE_SIDE,
        );
        resolve(c.toDataURL("image/png"));
      } catch {
        reject(new Error("read"));
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("read"));
    };
    img.src = url;
  });
}
