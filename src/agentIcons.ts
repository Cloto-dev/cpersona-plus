// An agent's mark, as the design prototype keeps and draws it. By default the
// pattern inside the disc is picked from the agent's name; the user may choose one
// of the five patterns instead, or put in a picture of their own. This module holds
// the rules only (no page, no storage): agentIconStore.ts keeps the choices.

export const FIGS = [
  "stripes",
  "crescent",
  "ring",
  "diamond",
  "quarters",
] as const;
export type Fig = (typeof FIGS)[number];

/** The patterns' names, as the picker labels them. */
export const FIG_NAMES: Record<Fig, string> = {
  stripes: "縞",
  crescent: "三日月",
  ring: "輪",
  diamond: "菱形",
  quarters: "四分割",
};

export type AgentIcon =
  { kind: "auto" } | { kind: "fig"; fig: Fig } | { kind: "img"; src: string };

/** Each agent's chosen mark; an agent not in it takes the automatic one. */
export type IconMap = ReadonlyMap<string, AgentIcon>;

const AUTO: AgentIcon = { kind: "auto" };

/** The pictures that may be put in. SVG is refused because it can carry a script. */
export const PICTURE_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const MAX_PICTURE_BYTES = 10 * 1024 * 1024;
/** A picture is cut to a square of this side when it is put in. */
export const PICTURE_SIDE = 128;

const isFig = (v: unknown): v is Fig =>
  typeof v === "string" && (FIGS as readonly string[]).includes(v);

/** Whether a stored entry is a mark this app can draw (a pattern or a picture). */
export function validIcon(v: unknown): v is AgentIcon {
  if (!v || typeof v !== "object") return false;
  const o = v as { kind?: unknown; fig?: unknown; src?: unknown };
  if (o.kind === "fig") return isFig(o.fig);
  return (
    o.kind === "img" &&
    typeof o.src === "string" &&
    /^data:image\/(png|jpeg|webp);base64,/.test(o.src)
  );
}

/** The stored choices from their text. Unreadable text keeps nothing; an entry
 * that cannot be drawn is left out; the pattern once called dots is the diamond. */
export function readIcons(text: string | null): Map<string, AgentIcon> {
  const map = new Map<string, AgentIcon>();
  let raw: unknown;
  try {
    raw = JSON.parse(text || "{}");
  } catch {
    return map;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return map;
  for (const [agent, v] of Object.entries(raw)) {
    const icon =
      v && typeof v === "object" && v.kind === "fig" && v.fig === "dots"
        ? { kind: "fig", fig: "diamond" }
        : v;
    if (validIcon(icon)) map.set(agent, icon);
  }
  return map;
}

/** The choices as text to store. */
export function writeIcons(map: IconMap): string {
  return JSON.stringify(Object.fromEntries(map));
}

export function iconFor(map: IconMap, agent: string): AgentIcon {
  return map.get(agent) ?? AUTO;
}

/** `map` with `agent`'s mark set to `icon`; the automatic mark is no entry. */
export function withIcon(
  map: IconMap,
  agent: string,
  icon: AgentIcon,
): Map<string, AgentIcon> {
  const next = new Map(map);
  if (icon.kind === "auto") next.delete(agent);
  else next.set(agent, icon);
  return next;
}

/** The mark a picker choice names ("auto", "fig:<pattern>"); anything else keeps `current`. */
export function choiceIcon(v: string, current: AgentIcon): AgentIcon {
  if (v === "auto") return AUTO;
  if (v.startsWith("fig:") && isFig(v.slice(4)))
    return { kind: "fig", fig: v.slice(4) as Fig };
  return current;
}

/** A short key that changes whenever the drawn mark would. */
export function iconVersion(icon: AgentIcon): string {
  if (icon.kind === "auto") return "a";
  if (icon.kind === "fig") return `f${icon.fig}`;
  return `i${icon.src.length}${icon.src.slice(-24)}`;
}

/** Why a file cannot be a picture, or null when it can. */
export function pictureProblem(file: {
  type: string;
  size: number;
}): "type" | "size" | null {
  if (!PICTURE_TYPES.includes(file.type)) return "type";
  if (file.size > MAX_PICTURE_BYTES) return "size";
  return null;
}

export function hash01(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++)
    h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0) / 4294967296;
}

export function mix01(s: string): number {
  let h = Math.floor(hash01(s) * 4294967296);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** The pattern the automatic mark takes for `agent`. */
export function autoFig(agent: string): Fig {
  return FIGS[Math.floor(mix01(`${agent}:k`) * FIGS.length)];
}

/** The inside of a mark, clipped to the circle already on the path: the picture
 * (`picture`, once it has loaded) or the pattern. */
export function paintInside(
  x: CanvasRenderingContext2D,
  R: number,
  agent: string,
  ink: string,
  icon: AgentIcon,
  picture: CanvasImageSource | null,
) {
  x.save();
  x.clip();
  if (icon.kind === "img") {
    if (picture) x.drawImage(picture, -R, -R, 2 * R, 2 * R);
    x.restore();
    return;
  }
  const fig = icon.kind === "fig" ? icon.fig : autoFig(agent);
  x.rotate(mix01(`${agent}:r`) * Math.PI);
  x.fillStyle = ink;
  x.strokeStyle = ink;
  if (fig === "stripes") {
    x.lineWidth = R * 0.32;
    for (const t of [-1, 0, 1]) {
      x.beginPath();
      x.moveTo(-2 * R, t * R * 0.66);
      x.lineTo(2 * R, t * R * 0.66);
      x.stroke();
    }
  } else if (fig === "crescent") {
    x.beginPath();
    x.arc(R * 0.45, 0, R * 0.95, 0, Math.PI * 2);
    x.fill();
  } else if (fig === "ring") {
    x.lineWidth = R * 0.28;
    x.beginPath();
    x.arc(0, 0, R * 0.55, 0, Math.PI * 2);
    x.stroke();
  } else if (fig === "diamond") {
    const a = R * 0.58;
    x.beginPath();
    x.moveTo(0, -a);
    x.lineTo(a, 0);
    x.lineTo(0, a);
    x.lineTo(-a, 0);
    x.closePath();
    x.fill();
  } else {
    x.fillRect(0, -R, R, R);
    x.fillRect(-R, 0, R, R);
  }
  x.restore();
}
