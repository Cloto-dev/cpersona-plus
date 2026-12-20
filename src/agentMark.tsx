// An agent's mark: a small disc with a pattern chosen from the agent's name, drawn
// as the design prototype draws it.
import { useEffect, useState } from "react";

function hash01(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++)
    h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0) / 4294967296;
}

function mix01(s: string): number {
  let h = Math.floor(hash01(s) * 4294967296);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const FIGS = ["stripes", "crescent", "ring", "diamond", "quarters"] as const;

/** The pattern inside the disc, clipped to the circle already on the path. */
function paintInside(
  x: CanvasRenderingContext2D,
  R: number,
  agent: string,
  ink: string,
) {
  x.save();
  x.clip();
  const fig = FIGS[Math.floor(mix01(`${agent}:k`) * FIGS.length)];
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

const cache = new Map<string, string>();

/** The mark as an image, drawn at twice its size so it stays sharp. */
function markUrl(agent: string, px: number, dark: boolean): string {
  const col = dark
    ? { base: "#a2aab3", ink: "#2b3036" }
    : { base: "#838b96", ink: "#ffffff" };
  const key = `${agent}|${px}|${col.base}|${col.ink}`;
  let url = cache.get(key);
  if (!url) {
    const c = document.createElement("canvas");
    c.width = c.height = px * 2;
    const x = c.getContext("2d");
    if (!x) return "";
    x.scale(2, 2);
    x.translate(px / 2, px / 2);
    x.beginPath();
    x.arc(0, 0, px / 2, 0, Math.PI * 2);
    x.fillStyle = col.base;
    x.fill();
    paintInside(x, px / 2, agent, col.ink);
    url = c.toDataURL();
    cache.set(key, url);
  }
  return url;
}

const darkQuery = matchMedia("(prefers-color-scheme: dark)");

/** Whether the appearance is dark now, following the system's setting. */
export function useDark(): boolean {
  const [dark, setDark] = useState(darkQuery.matches);
  useEffect(() => {
    const on = () => setDark(darkQuery.matches);
    darkQuery.addEventListener("change", on);
    return () => darkQuery.removeEventListener("change", on);
  }, []);
  return dark;
}

export function AgentMark({ agent, px }: { agent: string; px: number }) {
  const dark = useDark();
  return (
    <i
      className="agm"
      data-ag={agent}
      data-px={px}
      style={{
        width: `${px}px`,
        height: `${px}px`,
        backgroundImage: `url("${markUrl(agent, px, dark)}")`,
      }}
    />
  );
}
