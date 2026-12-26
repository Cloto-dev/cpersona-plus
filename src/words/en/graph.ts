// What the screens say of this part, in English.
import { fmt } from "../../format";
import type { Words } from "../index";
import { count } from "./count";

const memories = (n: number) => count(n, "memory", "memories");
const first = (prio: boolean) =>
  prio ? "most recalled first" : "newest first";

export const graph: Words["graph"] = {
  loading: "Loading memories for the graph…",
  nothing: "No memories to show in the graph",

  scale: "Scale",
  agents: "Agents",
  // As long as the narrowest window with room for one line of them allows.
  hints: [
    "Drag background to move",
    "Scroll to zoom",
    "Click a point to view it",
    "Drag selected point to move",
  ],

  search: {
    results: (query, n) => `Recall results for "${query}": ${fmt(n)}`,
    clear: "Clear search",
  },

  display: {
    title: "Display",
    lead: "Points are memories, placed by agent. Lines connect memories with similar content.",
    shown: (shown, total, pick) =>
      shown < total
        ? `Showing ${fmt(shown)} of ${memories(total)} (${first(pick === "recall")})`
        : memories(total),
    limited: (total, given, n, prio) =>
      given < total
        ? `Showing up to ${fmt(n)} of the newest ${fmt(given)} memories${prio ? `, ${first(prio)}` : ""}, out of ${fmt(total)} in total (zoom in to show more)`
        : `Showing up to ${fmt(n)} of ${memories(total)}, ${first(prio)} (zoom in to show the rest)`,
    layer: {
      declared: "Declared relations",
      similar: "Similar content (automatic)",
      structure: "Groups by agent",
    },
    lines: (n) => count(n, "line"),
    similarNote:
      'The lines of "Similar content" are calculated from the stored embeddings. They are not relations declared by an agent.',
    colourByAgent: "Color by agent",
  },

  memory: {
    reading: "Loading the text of the memory…",
    unread: "The text of the memory could not be loaded.",
    recalled: (n) => count(n, "recall"),
    similar: (n, max) =>
      n > 0
        ? `Similar memories: ${fmt(n)} · highest ${max.toFixed(2)}`
        : `Similar memories: ${fmt(n)}`,
    open: "Open details",
    centre: "Center this memory",
  },

  agent: {
    changeIcon: "Change icon",
    changeInProfile: "Change icon in Profiles",
  },

  icon: {
    close: "Close",
    lead: "Choose a pattern or a picture.",
  },
};
