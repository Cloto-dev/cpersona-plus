// What the memory screens and the page of a record say, in English.
import { fmt } from "../../format";
import type { Words } from "../index";
import { count } from "./count";

export const memory: Words["memory"] = {
  recalls: (n) => `Recalls: ${fmt(n)}`,

  overview: {
    loading: "Loading the memory overview…",
    before: "",
    after: (memories, episodes, agents, span) =>
      ` ${memories === 1 ? "memory" : "memories"}, ${count(episodes, "episode")}, ${count(agents, "agent")}.${
        span ? ` Records from ${span.first} to ${span.last} are stored.` : ""
      }`,
    recent: "Recent memories",
    recentOrder: "The most recently stored are shown first.",
    noRecent: "There are no recent memories.",
    recalled: "Often recalled memories",
    recalledOrder: "The most recalled are shown first.",
    noRecalled: "No memory has been recalled.",
    byAgent: "By agent",
  },

  list: {
    loading: "Loading memories…",
    unit: (n) => (n === 1 ? " memory" : " memories"),
    none: "No memories",
    noMatch: "No matching memories",
  },

  episodes: {
    loading: "Loading episodes…",
    count: (n) => count(n, "episode"),
    none: "No episodes",
    noMatch: "No matching episodes",
  },

  empty: {
    title: "No memories",
    text: "When you talk with an AI app, decisions and the reasons for them are stored here. If no AI app is connected, connect one first.",
  },

  unavailable: {
    failed: "Could not load the data",
    searchFailed: "The search failed",
    serviceError: "An error occurred in the CPersona service.",
    error: "Error",
    start: "Start",
    setup: "Open Setup",
  },

  reach: {
    store: "The service for the store ",
    starting: " is starting. If nothing is shown after it has started, reload.",
    stopped: (by) =>
      ` is stopped. AI apps cannot use the memories either.${
        by === "start"
          ? " The memories are shown once it is started."
          : by === "setup"
            ? " To start it from CPersona+, setup or a repair is needed."
            : ""
      }`,
    notStarted:
      " is not started. The AI app's CPersona is older than 2.7, so automatic start is not supported. The memories are shown once the service is started.",
    idle: ' is idle. It starts automatically the next time an AI app uses the memories, and you can start it with "Start".',
    noService: (needsSetup) =>
      `The AI app's CPersona is older than 2.7, so there is no service to connect to. ${
        needsSetup ? "After setting up CPersona+, switch" : "Switch"
      } to the CPersona included with CPersona+ on the "Connections" screen. The memories are shown after an AI app next uses them.`,
    remote:
      "The AI app is connected to a remote server that is not registered. To show the memories, add the server.",
    unset: (connector) =>
      `The memories cannot be shown because CPersona+ setup is not complete. After setup, use memories in an AI app.${
        connector
          ? " Memories of a CPersona used through a claude.ai connector are not shown here."
          : ""
      }`,
    damaged:
      "The installed CPersona does not start correctly. Repair it in Setup.",
    unknown:
      "The CPersona service is not started or does not respond. It starts automatically when an AI app uses the memories. Reload after it has started.",
  },

  page: {
    to: {
      list: "All memories",
      episodes: "All episodes",
      search: "Search results",
      overview: "Overview",
      network: "Graph view",
    },
    previous: "Previous memory",

    copy: "Copy text",
    copied: "Copied",
    copyFailed: "Could not copy",
    onGraph: "Show in graph view",

    stored: "Stored",
    recalls: "Recalls",
    lastRecalled: "Last recalled",
    lock: "Lock",
    locked: "Locked",
    unlocked: "Not locked",
    project: "Project",
    channel: "Channel",
    started: "Started",
    ended: "Ended",
    keywords: "Keywords",
    number: "Record number",

    similar: "Similar memories",
    noSimilar: "No similar memories",
    noVector: "Similar memories cannot be shown because there is no embedding",
    similarLoading: "Loading memories…",
    similarFailed: "Could not load",

    instead: {
      memory: {
        gone: "This memory cannot be found because it was deleted",
        failed: "Could not load the memory",
        loading: "Loading the memory…",
      },
      episode: {
        gone: "This episode cannot be found because it was deleted",
        failed: "Could not load the episode",
        loading: "Loading the episode…",
      },
    },

    notDrawn: "This memory is not shown in the graph view",
  },
};
