// What the entity screen says, in English.
import { fmt } from "../../format";
import type { Words } from "../index";
import { count } from "./count";

export const entities: Words["entities"] = {
  loading: "Loading entities…",
  lead: "Names declared by agents (people, projects, places and so on). The most mentioned are shown first.",

  empty: {
    title: "No entities",
    what: "Entities are the names of people, projects, places and so on that agents declare. They are used to link memories about the same thing.",
    how: "To add an entity, tell a connected AI app something like this:",
    example: '"Remember that Caroline and Melanie are friends"',
  },

  search: "Search names and aliases",
  count: (n) => fmt(n),
  matched: (n, all) => `${fmt(n)} of ${fmt(all)}`,
  list: "List of entities",
  aliasesOf: "Aliases: ",
  mentions: (n) => count(n, "mention"),
  relations: (n) => count(n, "relation"),
  noMatch: "No matching entities",
  shorter: "Use a shorter search term.",

  card: {
    title: "Selected entity",
    none: "No entity is selected",
    copy: "Copy name",
    copied: "Copied",
    copiedName: (name) => `Copied ${name}`,
    notInResults: "Not in the search results.",
    aliases: "Aliases",
    agent: "Agent (declared by)",
    declared: "Declared",
    shows: "Content shown",
    tabs: { mentions: "Mentioned in", relations: "Relations" },
    noMentions: "No memories or episodes are declared to mention this entity.",
    noRelations: "No relations are declared.",
    follow: (said, other) => `${said}. Show ${other} in the list`,
  },
};
