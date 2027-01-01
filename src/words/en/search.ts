// What the search says, in English.
import { fmt } from "../../format";
import type { Words } from "../index";
import { count } from "./count";

export const search: Words["search"] = {
  bar: "Search",
  ask: "Recall memories",
  best: "Top recall results",
  submit: "Search",
  goes: {
    list: "Show in Memories",
    eps: "Show in Episodes",
    net: "Show in Graph view",
  },
  found: {
    list: (n) => `${fmt(n)} in Memories`,
    eps: (n) => `${fmt(n)} in Episodes`,
    net: (n) => `${fmt(n)} in Graph view`,
  },
  running: "Searching…",
  failed: "Search error",

  results: (query, n) => `Recall results for "${query}": ${fmt(n)}`,
  resultsRunning: (query) => `Getting recall results for "${query}"…`,
  clear: "Clear search",

  timedOut: ({ searched, readable }) =>
    `Only ${fmt(searched)} of ${count(readable, "agent")} ${
      searched === 1 || readable === 1 ? "was" : "were"
    } searched because of a timeout.`,
  noModel:
    "Some of these results were found without the embedding model. Content close in meaning but worded differently may not be found.",
  undrawn: (n) =>
    `The graph view covers only the latest memories, so ${count(n, "search result")} ${
      n === 1 ? "is" : "are"
    } not shown.`,
};
