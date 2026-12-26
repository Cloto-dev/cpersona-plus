// What the history says, in English.
import { fmt } from "../../format";
import type { Words } from "../index";
import { count as counted } from "./count";

const items = (n: number) => counted(n, "item");

export const history: Words["history"] = {
  title: "History",
  back: "All history",
  filter: "Filter by question or record number (such as mem:12)",
  kind: "Kind",
  agent: "Agent",
  all: "All",
  allWrites: "Writes",
  clear: "Clear filters",
  reload: "Reload",
  today: "Today",
  yesterday: "Yesterday",
  everyAgent: "All agents",

  loading: "Loading the history…",
  loadingPage: "Loading…",
  nothingYet: "No history",
  noMatch: "No matching history",
  tooOld: "The running version of CPersona is too old to show the history",
  recallsOff: '"Record recalls" is off',
  toRecording: "Open Settings",
  dropped: "Some writes could not be recorded",
  moreFailed: "Could not load more",
  pageFailed: "Could not load",

  noQuestion: "No question",
  deleted: "Deleted record",
  unreadable: "Record deleted, or not visible to you",
  profile: "Profile",
  deep: "Broad recall",
  returnedIt: "In the results",
  candidateOnly: "Candidate only",

  stagesTitle: "From candidates to results",
  stages: {
    candidates: "Candidates found",
    passed: "Met the threshold",
    kept: "Above relevance drop",
    returned: "Results",
  },
  items: "Combined results",
  left: "Candidates not in the results",
  none: "None",
  showAll: "Show all",
  score: (score) => `Relevance ${score}`,
  reserved: "Added separately",
  belowGate: "Below the threshold",
  noted: (notes) => notes.join(" · "),
  reasons: {
    score: (score, threshold) =>
      `Relevance ${score} is below the threshold ${threshold}`,
    gate: "Relevance below the threshold",
    smallProfile: "Agent with few memories",
    unscored: "Relevance not calculated",
    drop: "Below the sharp drop in relevance",
    count: "Over the maximum number",
    bundled: "Combined into another result",
  },

  question: "Question",
  change: "What changed",
  content: "Current content",
  records: "Affected records",
  recordHistory: "History of this record",
  wholeHistory: (ref) => `Show all history of ${ref}`,
  restOfRefs: (n) =>
    n === null
      ? "The numbers of some records are not saved."
      : n === 1
        ? "The number of 1 other record is not saved."
        : `The numbers of ${fmt(n)} other records are not saved.`,
  notKept: "The history does not keep the content from before a change.",
  gone: "This record has been deleted.",
  sameExists:
    "No new memory was saved, as a memory with the same content already exists.",
  truncated: "The part over the maximum length was not saved.",

  facts: {
    via: "Written through",
    chars: "Characters",
    lock: "Lock",
    folder: "Folder",
    declared: "Relations",
    counts: "Counts",
    ops: "Operations",
    folderOps: "Folder operations",
    skipped: "Skipped",
  },
  locked: "Locked",
  unlocked: "Not locked",
  lockedToo: "Locked when saved",
  filed: "Set",
  via: {
    mcp: "AI app",
    gateway: "AI app (gateway tool)",
    batch: "Batch operation of the app or a command",
    checkup: "Checkup command",
  },

  counted: {
    memories: (n) => counted(n, "memory", "memories"),
    episodes: (n) => counted(n, "episode"),
    profiles: (n) => counted(n, "profile"),
    entities: (n) => counted(n, "entity", "entities"),
    aliases: (n) => counted(n, "alias", "aliases"),
    mentions: (n) => counted(n, "mention"),
    relations: (n) => counted(n, "relation"),
    folders: (n) => counted(n, "folder"),
    retracted: (n) => `${fmt(n)} withdrawn`,
    add: (n) => `${fmt(n)} added`,
    update: (n) => `${fmt(n)} changed`,
    delete: (n) => `${fmt(n)} deleted`,
    lock: (n) => `${fmt(n)} locked`,
    unlock: (n) => `${fmt(n)} unlocked`,
  },
  found: (n) => fmt(n),
  count: items,
  list: (amounts) => amounts.join(", "),

  kinds: {
    recall: "Recall",
    store: "Save",
    update: "Change",
    delete: "Delete",
    episode: "Episode",
    profile: "Profile",
    lock: "Lock",
    declare: "Relations",
    folders: "Folders",
    merge: "Merge",
    import: "Import",
    export: "Export",
    repair: "Repair",
    batch: "Batch",
  },
  tools: {
    unlock_memory: "Unlock",
    delete_episode: "Delete",
  },

  done: {
    profile: "Updated the profile",
    declared: (what) => (what ? `Registered ${what}` : "Updated relations"),
    retracted: (n) => `Withdrew ${counted(n, "registration")}`,
    filed: (n) => `Organized ${counted(n, "record")}`,
    folders: (what) =>
      what ? `Organized folders (${what})` : "Organized folders",
    copied: (from, to) => `Copied memories from ${from} to ${to}`,
    moved: (from, to) => `Moved memories from ${from} to ${to}`,
    imported: (what) => (what ? `Imported ${what}` : "Import"),
    exported: (what) => (what ? `Exported ${what}` : "Export"),
    erased: (agent) => `Deleted all data of ${agent}`,
    erasedAll: "Deleted all data of all agents",
    repaired: (n) => (n > 0 ? `Repaired ${items(n)}` : "Repair"),
    batch: (what) => what || "Batch operation",
  },
};
