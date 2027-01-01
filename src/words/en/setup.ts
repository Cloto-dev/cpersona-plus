// What the screens say of this part, in English.
import type { Words } from "../index";

export const setup: Words["setup"] = {
  name: "Setup",
  update: "Update",
  step: (n) => `Step ${n} of 4`,
  changeable: "You can change the AI app connections after setup.",
  asking: "Checking…",
  ofApp: (app, text) => `${app}: ${text}`,

  store: {
    title: "Store",
    choose: "Choose a store",
    lead: "Memories are saved in a file on this computer.",
    lost: "Could not load the information about the store.",
    unkept: "Could not save the choice of store.",
    options: {
      existing: "Use the existing store",
      new: "Create a new store",
    },
    empty: "Creates an empty store",
    made: "The store created in the last setup",
    lastUsed: (day) => `Last used on ${day}`,
    notShared: (apps) =>
      `Memories are not shared with AI apps that use another store${apps.length ? ` (${apps.join(", ")})` : ""}`,
  },

  model: {
    title: "Embedding model",
    lead: "This model finds memories that are worded differently from the search terms.",
    ready: "The embedding model is already downloaded.",
    later:
      "The size and the source are shown after the installation. Nothing is downloaded until you allow it.",
    setElsewhere:
      "The search settings are already set in another AI app, so no download is needed.",
    words:
      "The CPersona in use does not support the model, so the store has keyword search only.",
    wordsInNew:
      "The CPersona in use does not support the model, so a new store has keyword search only.",
    facts: {
      model: "Model",
      size: "Size",
      from: "Source",
      dir: "Location",
    },
    size: (mb) => `About ${mb} MB`,
    host: (host) => `${host} (verified with SHA-256 after the download)`,
    downloads: (host, mb) => `Downloads about ${mb} MB from ${host}.`,
    downloadsModel: "Downloads the embedding model.",
    savedTo: (what, dir) => `${what} The model is saved to ${dir}.`,
  },

  apps: {
    title: "AI app connections",
    choose: "Choose AI apps",
    lead: "Choose the AI apps to connect.",
    lost: "Could not load the AI apps' settings.",
    addsLine: "Adds one line of MCP settings.",
    addsBoth: "Adds one line of MCP settings and installs the plugin.",
    replaces:
      "Removes the CPersona plugin that came from another source and installs the CPersona+ plugin.",
    pluginAlone:
      "Only the CPersona+ plugin is installed, without the MCP settings.",
    hasLine: "One line of MCP settings is already added.",
    hasBoth:
      "One line of MCP settings is already added and the plugin is installed.",
    approve: (app) => `Open /hooks in ${app} and approve the hooks.`,
    noPlugin: "Could not install the plugin.",
    reasons: {
      missing: "Not found on this computer.",
      unsupported:
        "Cannot connect because the settings file the AI app reads could not be determined.",
      not_opened:
        "Cannot connect because the AI app has not been opened since it was installed.",
      unreadable: "Could not read the AI app's settings file.",
      other_install: "Uses a CPersona not installed by CPersona+.",
      store_settings:
        "Another AI app uses the same store with different settings. Choose another store in step 1.",
      store_settings_last:
        "The settings differ from the last settings of the store. Choose another store in step 1.",
      newer: "Cannot connect because the CPersona in use is a newer version.",
      no_command:
        "Settings not changed because the AI app's command was not found.",
      no_copy: "Settings not changed because the backup could not be made.",
      failed: "Could not change the settings.",
    },
  },

  install: {
    title: "Install",
    parts: "Python, CPersona",
    partsAndModel: "Python, CPersona, model",
  },

  run: {
    rows: {
      model: "Embedding model (bge-m3 int8)",
      check: "Verification (SHA-256)",
      service: "Service start",
    },
    status: {
      waiting: "Pending",
      asks: "Needs permission",
      working: "In progress",
      verifying: "Verifying",
      done: "Done",
      matches: "Matches",
      failed: "Failed",
      leftOut: "Not included",
      notSupported: "Not supported",
      notDownloaded: "Not downloaded",
      notStarted: "Not started",
    },
    packages: (done, total) =>
      `${done}/${total} ${total === 1 ? "package" : "packages"}`,
    notes: {
      declined:
        "The store has keyword search only. You can download the model in Settings.",
      noApps: "This CPersona+ cannot connect AI apps.",
      held: "The service is stopped. You can start it on the Processes screen.",
      startsOnceConnected:
        "After an AI app is connected, the service starts automatically when a memory is used.",
      startsOnUse: "Starts automatically when a memory is next used.",
    },
    reasons: {
      installer_missing:
        "Cannot install because the installer program (uv) was not found.",
      busy: "Cannot start because another setup is running.",
      network: "Could not download because of a network problem.",
      hash_mismatch: "The downloaded file is damaged.",
      disk_full: "There is not enough free disk space.",
      permission: "Access to a file or folder is not allowed.",
      does_not_start: "The installed CPersona could not be started.",
      newer_installed: "Stopped because a newer CPersona is already installed.",
    },
    unknownReason: "The operation was not completed.",
    now: {
      python: "Preparing Python…",
      cpersona: "Installing CPersona…",
      model: "Downloading the embedding model…",
      check: "Verifying the downloaded model…",
      apps: "Adding CPersona to the AI apps' settings…",
      service: "Starting the service…",
    },
    allDone: "Setup complete",
    stopped: "Setup failed",
    asks: "Waiting for permission to download the embedding model",
    updated: "Update complete",
    updatedLead:
      "Restart the AI apps connected with CPersona+ to use the new version of CPersona.",
    updateFailed: "Update failed",
    updating: "Updating…",
    done: "Setup complete",
    connectLead:
      'To use CPersona, connect an AI app under "Connections" in the left menu.',
    restartLead: "Restart the connected AI apps to use CPersona.",
    failed: "Setup failed",
    going: "Setting up…",
    goingLead:
      "This takes a few minutes and continues even if you close the screen.",
    laterLead:
      "If you close this screen, you can resume the next time you open CPersona+.",
  },

  buttons: {
    back: "Back",
    next: "Next",
    downloadNext: "Download and continue",
    connectNext: "Connect and continue",
    done: "Done",
    open: "Open CPersona+",
    later: "Set up later",
    skip: "Skip the download",
    download: "Download",
    retry: "Try again",
  },
};
