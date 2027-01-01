// What the screens say of this part, in English.
import type { Plan } from "../../connections/apps";
import type { Words } from "../index";

const STARTS: Record<Plan["starts"], string> = {
  uvx: "started with uvx",
  pipx: "started with pipx",
  uv: "started with uv",
  command: "started with the cpersona command",
  python: "started with Python",
  checkout: "started from source code",
};

const state = (connected: boolean) =>
  connected ? "Connected" : "Not connected";

/** "A", "A and B", "A, B, and C". */
const all = (names: string[]) =>
  names.length < 3
    ? names.join(" and ")
    : `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;

export const connections: Words["connections"] = {
  title: "AI app connections",
  loading: "Checking the settings of the AI apps…",
  failed: "Could not check the settings of the AI apps",
  none: "No matching AI apps",

  buttons: {
    connect: "Connect",
    install: "Install",
    switch: "Switch",
    switchPlugin: "Switch plugin",
    undo: "Undo",
    disconnect: "Disconnect",
    disconnectAll: "Disconnect all",
    howToApprove: "How to approve",
    openSetup: "Open Setup",
    changeStore: "Change store",
  },
  agree: {
    connect: "Connect",
    install: "Install",
    switch: "Switch",
    undo: "Undo",
    disconnect: "Disconnect",
    cancel: "Cancel",
  },

  line: {
    state,
    // What comes after the state begins with a small letter.
    also: (connected, text) => `${state(connected)}, ${text}`,
    missing: "Not found",
    busy: "Working…",
    checking: "Checking…",
    needsApproval: "The hooks need approval",
    noPlugin: "The CPersona+ plugin is not installed",
    otherPlugin: "Uses a CPersona plugin from another source",
    otherToo: "settings of another CPersona also remain",
    through: (app) => `may use CPersona through the settings of ${app}`,
    onlyPlugin: "only the plugin is installed",
  },

  // Those of a CPersona in use, "other_install" and "remote", come after "Connected, " too.
  reasons: {
    unsupported:
      "Cannot connect because the settings file the AI app reads could not be determined",
    not_opened:
      "Cannot connect because the AI app has not been opened since it was installed",
    unreadable: "Could not read the AI app's settings file",
    other_install: "uses a CPersona not installed by CPersona+",
    not_set_up: "Cannot connect until the initial setup is complete",
    damaged: "The installed CPersona could not be started",
    store_settings:
      "Cannot connect because another AI app uses the same store with different settings",
    store_settings_last:
      "Cannot connect because the last settings of the store differ from those of CPersona+",
    newer: "Cannot connect because the CPersona in use is a newer version",
    no_command:
      "Settings not changed because the AI app's command was not found",
    entry_lost:
      "The CPersona settings were lost during the change, so connect again",
    no_copy: "Settings not changed because the backup could not be made",
    plugin_settings:
      "Could not disconnect because settings.json cannot be read",
    remote: "uses a CPersona on the network that cannot be switched",
    not_told: "Cannot switch because the settings could not be checked",
    unversioned:
      "Cannot switch because the CPersona version could not be checked",
    folder_only:
      "Cannot switch because the settings apply only to certain folders",
    turned_off: "Cannot switch because it is turned off in the AI app",
  },
  noSwitch: {
    not_set_up: "Cannot switch until the initial setup is complete",
    store_settings:
      "Cannot switch because another AI app uses the same store with different settings",
    store_settings_last:
      "Cannot switch because the last settings of the store differ from those of this AI app",
    newer: "Cannot switch because the CPersona in use is a newer version",
  },
  notChanged: "Could not change the settings",
  notInstalled: "Could not install the plugin",
  notRemoved: "Could not remove the plugin",
  notUndone: "Could not restore the settings from before the switch",
  installNeedsSetup: "Cannot install until the initial setup is complete",

  asks: {
    beginsStore:
      "The existing store has additional settings and cannot be used, so a new, empty store is used after connecting. Existing memories are not deleted.",
    replacesPlugin:
      "This removes the CPersona plugin that came from another source and installs the CPersona+ plugin.",
    installEndsUndo: 'After installing, "Undo" is no longer available.',
    disconnectEndsUndo:
      'This removes the switched settings. After disconnecting, "Undo" is no longer available.',
    undo: "If the CPersona from before the switch is an older version, it may fail to read the store.",
    disconnectAll:
      "This removes the settings and plugins that CPersona+ added or switched. The settings files are backed up first, and saved memories are not deleted.",
  },

  plan: {
    entry: "Setting name",
    current: "Current CPersona",
    currentIs: (version, starts) => `${version} (${STARTS[starts]})`,
    after: "After the switch",
    afterIs: (version) => `${version} (comes with CPersona+)`,
    store: "Store",
    keeps: "Unchanged settings",
    names: (settings) => settings.join(", "),
    keepsNone: "None",
    means: (app) =>
      `This changes only how CPersona is started. The current CPersona and saved memories are not deleted. It takes effect after ${app} is restarted.`,
    others: (apps) =>
      apps.length === 1
        ? `${all(apps)} uses the same store. Switching it as well is recommended.`
        : `${all(apps)} use the same store. Switching them as well is recommended.`,
    undetected:
      "If a connection that CPersona+ cannot detect uses the same store with different settings, one of the connections may be refused after the switch.",
  },

  approval: {
    steps: [
      "Open Codex and enter /hooks.",
      "Select the CPersona hooks and approve them.",
      'After approving, press "Check approval".',
    ],
    check: "Check approval",
    notYet: "The CPersona hooks in Codex are not approved.",
  },
};
