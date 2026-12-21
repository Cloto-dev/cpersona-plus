// An agent's mark: a small disc with the pattern or picture the store of marks
// holds for the agent (by default a pattern chosen from the agent's name), drawn
// as the design prototype draws it.
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  getIcon,
  iconImage,
  iconsVersion,
  onIcons,
  paintIcon,
} from "./agentIconStore";
import { type AgentIcon, iconVersion } from "./agentIcons";

const cache = new Map<string, string>();

/** The mark as an image, drawn at twice its size so it stays sharp. */
function markUrl(
  agent: string,
  px: number,
  dark: boolean,
  icon: AgentIcon,
): string {
  const col = dark
    ? { base: "#a2aab3", ink: "#2b3036" }
    : { base: "#838b96", ink: "#ffffff" };
  const ready = icon.kind === "img" ? (iconImage(icon.src) ? 1 : 0) : 1;
  const key = `${agent}|${px}|${iconVersion(icon)}|${col.base}|${col.ink}|${ready}`;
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
    paintIcon(x, px / 2, agent, col.ink, icon);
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

/** `agent`'s mark as the store holds it, or the mark `icon` names (a picker's choice). */
export function AgentMark({
  agent,
  px,
  icon,
}: {
  agent: string;
  px: number;
  icon?: AgentIcon;
}) {
  const dark = useDark();
  useSyncExternalStore(onIcons, iconsVersion);
  const drawn = icon ?? getIcon(agent);
  return (
    <i
      className="agm"
      data-ag={agent}
      data-px={px}
      data-icon={icon?.kind === "fig" ? `fig:${icon.fig}` : undefined}
      style={{
        width: `${px}px`,
        height: `${px}px`,
        backgroundImage: `url("${markUrl(agent, px, dark, drawn)}")`,
      }}
    />
  );
}
