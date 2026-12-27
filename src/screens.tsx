// The screens the window can show, in the order and with the names of the design prototype.
import type { ReactNode } from "react";
import type { Filter } from "./connections/apps";
import { W } from "./words";

const { screens, screenGroups, sections, sectionGroups, filters } = W.shell;

export type View = "mem" | "conn" | "proc" | "set";

export type MemoryScreen =
  | "overview"
  | "list"
  | "episodes"
  | "profiles"
  | "entities"
  | "network"
  | "health"
  | "history";

export type SettingsSection =
  | "general"
  | "graph"
  | "network"
  | "cpersona"
  | "model"
  | "update"
  | "report"
  | "about";

/** What the connections view shows: the AI apps of a filter, a registered server by its id,
 * or the way to add one. */
export type ConnectionPlace = Filter | `r_${string}` | "add";

/** A side list, from its top: small headings, and the screens under them. */
export type SideEntries<Id> = (
  | { heading: string }
  | { id: Id; label: string; icon: ReactNode }
)[];

const GRAPH_ICON = (
  <>
    <circle cx="5" cy="14" r="2" />
    <circle cx="15" cy="14" r="2" />
    <circle cx="10" cy="5" r="2" />
    <path d="M6.2 12.4 8.9 6.7M13.8 12.4 11.1 6.7M7 14h6" />
  </>
);

export const MEMORY_SCREENS: SideEntries<MemoryScreen> = [
  {
    id: "overview",
    label: screens.overview,
    icon: (
      <>
        <rect x="3" y="3" width="6" height="6" rx="1" />
        <rect x="11" y="3" width="6" height="6" rx="1" />
        <rect x="3" y="11" width="6" height="6" rx="1" />
        <rect x="11" y="11" width="6" height="6" rx="1" />
      </>
    ),
  },
  { heading: screenGroups.records },
  {
    id: "list",
    label: screens.list,
    icon: <path d="M4 5h12M4 10h12M4 15h8" />,
  },
  {
    id: "episodes",
    label: screens.episodes,
    icon: (
      <>
        <circle cx="10" cy="10" r="7" />
        <path d="M10 6v4l3 2" />
      </>
    ),
  },
  {
    id: "profiles",
    label: screens.profiles,
    icon: (
      <>
        <circle cx="10" cy="7" r="3" />
        <path d="M4 17c.8-3.2 3.2-5 6-5s5.2 1.8 6 5" />
      </>
    ),
  },
  { heading: screenGroups.links },
  {
    id: "entities",
    label: screens.entities,
    icon: (
      <>
        <path d="M3 10.5V4h6.5l7.5 7.5-6.5 6.5z" />
        <circle cx="6.5" cy="7.5" r="1" />
      </>
    ),
  },
  { id: "network", label: screens.network, icon: GRAPH_ICON },
  { heading: screenGroups.manage },
  {
    id: "health",
    label: screens.health,
    icon: <path d="M2 10h3.5l2-5 4 10 2-5H18" />,
  },
  {
    id: "history",
    label: screens.history,
    icon: (
      <>
        <path d="M3.5 10a6.5 6.5 0 1 0 2-4.7" />
        <path d="M3 3.5v3h3" />
        <path d="M10 6.5V10l2.5 1.5" />
      </>
    ),
  },
];

export const SETTINGS_SECTIONS: SideEntries<SettingsSection> = [
  { heading: sectionGroups.app },
  {
    id: "general",
    label: sections.general,
    icon: (
      <>
        <circle cx="13" cy="6" r="2" />
        <circle cx="7" cy="14" r="2" />
        <path d="M3 6h8M15 6h2M3 14h2M9 14h8" />
      </>
    ),
  },
  { id: "graph", label: sections.graph, icon: GRAPH_ICON },
  {
    id: "network",
    label: sections.network,
    icon: (
      <>
        <circle cx="10" cy="10" r="7" />
        <path d="M3 10h14M10 3c2 2 3 4.4 3 7s-1 5-3 7c-2-2-3-4.4-3-7s1-5 3-7z" />
      </>
    ),
  },
  { heading: sectionGroups.memory },
  {
    id: "cpersona",
    label: sections.cpersona,
    icon: (
      <>
        <ellipse cx="10" cy="5" rx="6" ry="2.5" />
        <path d="M4 5v10c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V5" />
        <path d="M4 10c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5" />
      </>
    ),
  },
  {
    id: "model",
    label: sections.model,
    icon: (
      <>
        <path d="M10 2.5 16.5 6v8L10 17.5 3.5 14V6z" />
        <path d="M3.5 6 10 9.5 16.5 6M10 9.5v8" />
      </>
    ),
  },
  { heading: sectionGroups.support },
  {
    id: "update",
    label: sections.update,
    icon: (
      <>
        <circle cx="10" cy="10" r="7" />
        <path d="M10 13.5v-7M7 9.3l3-3 3 3" />
      </>
    ),
  },
  {
    id: "report",
    label: sections.report,
    icon: (
      <>
        <path d="M4 3.5h12a1 1 0 0 1 1 1V13a1 1 0 0 1-1 1H9.5L6 17v-3H4a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1z" />
        <path d="M10 6.5v2.7M10 11.3v.01" />
      </>
    ),
  },
  {
    id: "about",
    label: sections.about,
    icon: (
      <>
        <circle cx="10" cy="10" r="7" />
        <path d="M10 9.3v4M10 6.6v.01" />
      </>
    ),
  },
];

export const CONNECTION_FILTERS: SideEntries<Filter> = [
  { heading: W.remotes.side.apps },
  {
    id: "all",
    label: filters.all,
    icon: <path d="M8 5h9M8 10h9M8 15h9M4 5v.01M4 10v.01M4 15v.01" />,
  },
  {
    id: "on",
    label: filters.on,
    icon: (
      <>
        <circle cx="10" cy="10" r="7" />
        <path d="M7 10.3 9.2 12.5 13.2 8" />
      </>
    ),
  },
  {
    id: "off",
    label: filters.off,
    icon: <circle cx="10" cy="10" r="7" strokeDasharray="1.6 3.9" />,
  },
];

/** What a side list calls one of its screens, which is the screen's title too. */
export function labelOf<Id>(entries: SideEntries<Id>, id: Id): string {
  for (const entry of entries)
    if ("id" in entry && entry.id === id) return entry.label;
  return "";
}
