// What the screens say of this part, in English.
import { fmt } from "../../format";
import type { Words } from "../index";
import { count } from "./count";

const STATES: Words["process"]["states"] = {
  running: "Running",
  stopped: "Idle",
  paused: "Stopped",
  starting: "Starting",
};

const DAMAGED = "The installed CPersona could not be started";

export const process: Words["process"] = {
  title: "Processes",
  loading: "Checking the state of the services…",
  failed: "Could not get the state of the services",
  stores: "Stores",
  noStores: "None",
  service: "CPersona service",
  shared: "Shared by all stores (this computer)",
  log: "Show log",

  states: STATES,
  unstarted: "Not started",
  mb: (n) => `${n} MB`,
  gb: (n) => `${n} GB`,
  running: (version, memory) =>
    [
      STATES.running,
      version && `version ${version}`,
      memory && `${memory} of RAM`,
    ]
      .filter(Boolean)
      .join(", "),
  lines: {
    stopped: `${STATES.stopped}, starts automatically when a memory is next used`,
    paused: `${STATES.paused}, AI apps cannot use memories until it is started`,
    starting: STATES.starting,
  },
  embeddingHeld: `${STATES.paused}, keyword search only until it is started`,

  verbs: { pause: "Pause", hold: "Stop", start: "Start" },
  notDone: {
    pause: "Could not pause",
    hold: "Could not stop",
    start: "Could not start",
  },
  notPausedBusy: "Could not pause because embeddings were being added",
  notUpdated: "Could not update",

  holdAsks: "Stop CEmbedding?",
  holdMeans:
    "Until it is started, all stores have keyword search only. Embeddings are not added to new memories either.",

  stuck: {
    outdated:
      "Cannot be started or stopped because the CPersona version is too old",
    damaged: DAMAGED,
    notSetUp: "Cannot be started until setup is complete",
    oldApps:
      "Does not start automatically because CPersona in the AI apps is older than 2.7",
    behind: "Some features are unavailable because the version is too old",
    leftHeld:
      "Some AI apps cannot use it because it is still set to be stopped",
  },
  noStore: {
    damaged: DAMAGED,
    notSetUp: "Setup is not complete",
    unused: "No store is in use on this computer",
  },
  ways: {
    setup: "Open Setup",
    renew: "Update",
    update: "Update",
  },

  vectors: {
    name: "Embedding model",
    remote: "Remote",
    remoteMeans: "Embeddings are computed on another computer",
    add: "Add now",
    openModel: "Open model settings",

    stopped: "Cannot check the embeddings because the service is not running",
    off: "Keyword search only because embeddings are off for this store",
    notSetUp:
      "Keyword search only because the embedding model is not downloaded",
    noServer:
      "Keyword search only because a CPersona installed in another way does not support CEmbedding",
    held: "Keyword search only because CEmbedding is stopped",
    unreadable: "Could not get the state of the embeddings",
    repairing: (left) => `Repairing and adding, ${fmt(left)} left`,
    done: "Embeddings added",
    unavailable:
      "Keyword search only because the embedding model is unavailable",
    adding: (done, total) => `Adding, ${fmt(done)} of ${fmt(total)} done`,
    queued: (left) => `Waiting to add, ${fmt(left)} left`,
    interrupted: (left) =>
      `Interrupted because the embedding model is unavailable, ${fmt(left)} left`,
    someFailed: (failed, left) =>
      `${fmt(failed)} could not be added, ${fmt(left)} not added in total`,
    without: (left) =>
      `${count(left, "record")} without an embedding, automatic adding is stopped`,

    addFailed: "Adding failed partway, but what was added is saved",
    addBusy: "Could not add embeddings because the store was being repaired",
  },
};
