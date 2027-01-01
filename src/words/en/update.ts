// What the app says of its own update, in English.
import type { Reason, Work } from "../../update/commands";
import type { Words } from "../index";

/** What an update waits for, inside the two sentences below. */
const works: Record<Work, string> = {
  setup: "setup",
  model: "embedding model download",
  embeddings: "adding embeddings",
  settings: "changing an AI app's settings",
  sign_in: "signing in to a remote server",
  service: "starting or stopping a service",
  memory: "saving a memory",
  draft: "the memory you are writing",
};

const once = (waits: Work[]) =>
  waits.length === 1 && waits[0] === "draft"
    ? "once you save the memory you are writing or clear its text"
    : `once this is done: ${waits.map((work) => works[work]).join(", ")}`;

/** Why it did not come to it, in place of the line under the app's version. */
const failed: Record<Reason, string> = {
  offline:
    "Could not connect to the update server because of a network problem",
  answer: "The update server did not give a valid response",
  signature: "Update canceled because its signature could not be verified",
  space: "Could not update because there is not enough free disk space",
  write:
    "Could not update because the location of CPersona+ cannot be written to",
  other: "Could not update",
};

export const update: Words["update"] = {
  /** The section in the settings' side list and its title. */
  section: "Updates",
  /** The button at the lower left of the window. */
  name: "Update",

  /** The first row: the switch, and the line under it. */
  auto: "Check for updates automatically",
  autoMeans:
    "Checks for updates once a day. Your version and system are not sent.",

  /** The second row's buttons. The second is also what a pointer over the button at the lower
   *  left is told. */
  check: "Check now",
  to: (version) => `Update to ${version}`,
  page: "Open download page",

  /** The line under the app's version, one for each state. */
  never: "Not checked for updates",
  off: 'Automatic checks are off. Press "Check now" to check.',
  newest: (at) => `You have the latest version. (Last checked: ${at})`,
  checking: "Checking…",
  available:
    "A new version is available. You can use memories during the update.",
  blocked: (waits) => `You can update ${once(waits)}`,
  /** Null: as it is read out, without how far it is. */
  downloading: (amount) =>
    amount === null ? "Downloading…" : `Downloading (${amount})`,
  waiting: (waits) =>
    `Downloaded. CPersona+ restarts automatically ${once(waits)}`,
  installing: "Installing. CPersona+ restarts when this is done.",
  readOnly: (version) =>
    `Cannot update to ${version} because the location of CPersona+ cannot be written to`,
  /** A newer version that needs a newer system, or that there is none of for this kind of
   *  computer. */
  unfit: (version) =>
    `Version ${version} is available, but it does not support this computer's system`,
  development: "Cannot check for updates because this is a development build",
  /** The app's own looks have failed for days. */
  stale: (days, at) =>
    `Could not check for updates for ${days} days${at === null ? "" : ` (last checked: ${at})`}`,
  notChecked: "Could not check for updates",
  failed,
  /** Inside those lines: a time of the same day. */
  today: (time) => `today ${time}`,

  /** After a new start that was to be of another version: under the app's version, and once
   *  over the memory screens, with the button beside it there. */
  notDone: (version) =>
    `The update to ${version} could not be completed. You can keep using the current version.`,
  open: "Open Updates",

  /** A third row, while an update waits for the text of a memory that no screen shows, as the
   *  store cannot be read: over that text, and the button that takes it away. */
  draft: "Memory you are writing",
  clearDraft: "Clear text",

  /** Under the two rows. */
  inner:
    "The built-in CPersona is updated right after CPersona+. Its new version is prepared in a separate location and tested before it replaces the old one. If the test fails, the current version stays in use.",

  /** In place of the rows, where the state could not be read. */
  lost: "Could not get the state of updates",

  /** Two rows of the settings' "external communication" section. */
  network: {
    check: {
      name: "Update check",
      means:
        'Checks for updates of CPersona+ once a day (can be turned off in "Updates")',
    },
    download: {
      name: "Update download",
      means: "Downloads CPersona+ from GitHub only when you start an update",
    },
  },
};
