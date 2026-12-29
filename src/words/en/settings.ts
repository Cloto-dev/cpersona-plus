// What the screens say of this part, in English.
import { fmt } from "../../format";
import type { Words } from "../index";
import { count } from "./count";

const decidedBy = (variable: string) =>
  `Cannot be changed because the environment variable ${variable} sets it`;

export const settings: Words["settings"] = {
  notChanged: "Could not change the setting",
  decidedBy,
  decidedByNote: (variable) => `${decidedBy(variable)}.`,
  reset: "Reset to default",
  cancel: "Cancel",
  cause: (detail) => `Error: ${detail}`,

  language: {
    title: "Display",
    name: "Language",
    system: "System setting",
  },

  general: {
    start: "Startup",
    startLost: "Could not get the startup settings",
    login: "Start at login",
    menuBar: "menu bar",
    taskTray: "system tray",
    showIn: (place) => `Show in the ${place}`,
    iconMeans: "When this is off, closing the window quits CPersona+",
    noIcon:
      "The icon could not be shown, or this environment does not support it",
  },

  graph: {
    limit: "Maximum memories shown",
    limitOfGraph: "Maximum memories shown in the graph view",
    unit: "memories",
    often: "Often recalled memories first",
  },

  store: {
    name: "Store",
    lost: "Could not get the store information",
    change: "Change",
  },

  tools: {
    name: "Shorten the tool list",
    lost: "Could not get the state of the tool list",
    details: "Details",
    changed: "Takes effect from the next session of the AI apps",
    named:
      "The AI apps' instruction files have tool names that are not in the short list",

    checking: "Checking the instruction files…",
    notChecked: "Could not check the instruction files",
    noService: "Cannot connect to the CPersona service.",
    found:
      "Words that match tool names not in the short list were found in the instruction files",
    someUnread: "Could not read some of the instruction files",
    inApp: (app) => `${app}: `,
    names: (tools) => tools.join(", "),
    unread: "Cannot be read",
    instead:
      "Tools that are not in the short list cannot be called by name. Change the calls to read_ops, write_ops, or destructive_ops.",
    projects: "The instruction files of individual projects were not checked.",
    shorten: "Use the short list",
  },

  recalls: {
    name: "Record recalls",
    keeps: (n) =>
      `While this is on, the question texts of the newest recalls are saved, up to ${fmt(n)}`,
    lost: "Could not get the current setting",
    clear: "Delete the recall log",
    clearAsks: (n) =>
      n === 1
        ? "Delete the 1 saved recall in the recall log, including its question text?"
        : `Delete all ${fmt(n)} saved recalls in the recall log, including their question texts?`,
    clearMeans:
      "Deleted recalls cannot be restored. Memories and the history of writes are not deleted.",
    clearAgree: "Delete",
    cleared: "The recall log was deleted",
    notCleared: "Could not delete the recall log",
  },

  command: {
    name: "cpersona command",
    lost: "Could not check the command",
    pathLost: "Could not check the PATH of the terminal",
    unused:
      "The CPersona+ command has been added, but has no effect in the terminal",
    notSetUp: "Cannot be added until the initial setup is complete",
    another: "A command not installed by CPersona+ is in use",
    none: "The terminal has no cpersona command",

    add: "Add",
    addAgree: "Add",
    remove: "Remove",
    showSteps: "Show steps",
    look: "Check again",
    copy: "Copy",
    copied: "Copied",

    adds: (place, current) =>
      `The command is added to ${place} and takes precedence over the current ${current}. The existing command is not removed.`,
    uninstall: 'Uninstall the existing cpersona, then press "Check again".',
    addLine: (file) =>
      `Add the following line to ${file}, then press "Check again".`,
  },

  model: {
    notSupported:
      "Cannot manage the embedding model because the installed CPersona does not support it",
    update: "Update",
    notSetUp:
      "Cannot manage the embedding model until the initial setup is complete",
    openSetup: "Open Setup",
    lost: "Could not check the state of the embedding model",

    facts: {
      model: "Model",
      check: "Verification",
      size: "Size",
      missing: "Missing embeddings",
      dir: "Location",
    },
    size: (mb) => `About ${fmt(mb)} MB`,

    check: {
      verifying: "Verifying",
      downloading: "Downloading",
      sizesMatch: "Size matches, SHA-256 not verified",
      matches: (at) => `SHA-256 matches (${at})`,
      today: (time) => `today ${time}`,
      damaged: "SHA-256 does not match (damaged)",
      incomplete: "Files are missing or their size does not match",
      outdated: "The CPersona in use does not support this model",
      cutOff: (amount) => `Download interrupted (${amount})`,
      absent: "Not downloaded",
    },

    missing: (memories, episodes) =>
      memories + episodes
        ? `${fmt(memories + episodes)} (${count(memories, "memory", "memories")}, ${count(episodes, "episode")})`
        : "0",
    missingLost: "Could not get the count",
    store: "Store",

    verifyingFiles: "Verifying the files…",
    downloadingModel: "Downloading the embedding model…",
    verifyAgain: "Verify again",
    download: "Download",
    resume: "Resume download",
    downloadAgain: "Download again",

    asks: "Download the embedding model?",
    means: (host, mb) =>
      `It is downloaded from ${host}. The size is about ${fmt(mb)} MB. If the download is interrupted, it can be resumed from where it stopped.`,
    meansAsSaid: (statement) =>
      `${statement} If the download is interrupted, it can be resumed from where it stopped.`,

    failed: {
      network:
        "Interrupted by a network problem, but what was downloaded is saved",
      hash_mismatch: "The downloaded file is damaged (SHA-256 does not match)",
      disk_full:
        "Could not download because there is not enough free disk space",
      permission:
        "Could not download because the location cannot be written to",
      other: "Could not download",
    },
  },

  network: {
    lead: "Usage data and crash reports are not sent.",
    install: {
      name: "Installing CPersona",
      means:
        "Downloads Python, CPersona, and CEmbedding during setup, repair, and updates",
    },
    model: {
      name: "Embedding model download",
      means: "Downloads about 590 MB from Hugging Face only if you allow it",
    },
    embeddings: {
      name: "External embedding server",
      means:
        "Sends the text of memories and episodes, and the search terms, only if such a server is specified in the settings of a store",
    },
    links: {
      name: "Problem report, source code, and download page links",
      means: "Opens the links in the browser and sends nothing automatically",
    },
  },

  report: {
    lead: "Nothing is sent automatically. The text of memories and your user name are not included.",
    allLost: "Could not get the information needed for the summary",
    someLost: "Could not get some of the information",
    notCopied: "Could not copy. Press ⌘C or Ctrl+C to copy.",
    copy: "Copy summary",
    copied: "Copied",
    open: "Open report page",

    names: {
      setup: "Initial setup",
      services: "Services",
      apps: "AI app connections",
      stores: "Stores",
    },
    line: (name, value) => `${name}: ${value}`,
    list: (values) => values.join(", "),
    lost: "Could not be read",
    lostOf: (name) => `${name} (could not be read)`,
    none: "None",
    setUp: "Complete",
    notSetUp: "Not complete",
    damaged: "Needs repair",
    damagedBy: (reason) => `Needs repair (${reason})`,
    service: (state, n) => `${state} (store ${n})`,
    connected: (app) => `${app} connected`,
    waits: (app) => `${app} waiting for approval (E-HOOK-TRUST)`,
  },

  about: {
    version: "Version",
    license: "License",
    source: "Source code",
  },
};
