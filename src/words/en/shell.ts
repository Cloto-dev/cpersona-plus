// What the window's frame and the pieces all the screens share say, in English.
import type { Words } from "../index";
import { update } from "./update";

export const shell: Words["shell"] = {
  rail: "View",
  views: {
    mem: "Memories",
    conn: "Connections",
    proc: "Processes",
    set: "Settings",
  },
  connectionsMeans: "AI app connections",
  search: "Search",
  searchWith: (keys) => `Search (${keys})`,
  searchRefused:
    "Search cannot be used because the version of the running CPersona is too old.",

  screens: {
    overview: "Overview",
    list: "Memories",
    episodes: "Episodes",
    profiles: "Profiles",
    entities: "Entities",
    network: "Graph view",
    health: "Store status",
    history: "History",
  },
  screenGroups: { records: "Records", links: "Links", manage: "Manage" },
  sections: {
    general: "General",
    graph: "Graph view",
    network: "External communication",
    cpersona: "CPersona",
    model: "Embedding model",
    update: update.section,
    report: "Report a problem",
    about: "About",
  },
  sectionGroups: { app: "App", memory: "Memories", support: "Support" },
  filters: { all: "All", on: "Connected", off: "Not connected" },

  again: "Reload",
  asking: "Checking…",
  noService: "Cannot connect to the CPersona service",
  appOnly: "This screen can be used only in the CPersona+ app",
  cut: "Could not load more",
  openConnections: "Open Connections",
  moreOf: (of) => `More actions: ${of}`,
};
