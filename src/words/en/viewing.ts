// What the screens say of looking at the memories of a CPersona on another computer, in
// English.
import type { Words } from "../index";

export const viewing: Words["viewing"] = {
  thisComputer: "This computer",
  servers: "Remote servers",
  storeHere: "Store on this computer",
  server: "Remote server",
  choose: "Store to show",
  manage: "Manage",

  band: "Showing the memories of a remote server (read-only)",
  back: "Back to this computer",

  empty:
    "This server has no memories. Decisions and the reasons for them are saved from conversations in connected AI apps.",

  toServer: "Open Connections",
  recheck: "Reload",
  rechecking: "Checking the server…",
  recheckFailed: "Could not reload.",

  noAnswer: "No response from the server",

  shownServer: "Remote server being shown",
  tag: "Remote",
  tagMeans: "A CPersona that runs on another computer",
  asking: "Checking…",
  connected: "Connected",
  noEmbeddings:
    "Keyword search only because the embedding model is unavailable",
  startingEmbeddings: "Preparing the embedding model…",

  network: "Remote servers",
  networkMeans:
    'Communicates with a server and its sign-in server only if you registered it in "Connections"',

  option: (label, standing) => `${label} (${standing})`,
  hidden: "Cannot be shown",
  standing: {
    yes: "Signed in",
    expired: "Expired",
    signed_out: "Not signed in",
    keychain_unavailable: "Cannot sign in",
  },

  whyNot: {
    auth_expired: {
      title: "You need to sign in again",
      text: "The memories cannot be shown because your sign-in has expired.",
      line: "You need to sign in again",
    },
    not_open: {
      title: "The memories of this server cannot be shown",
      text: (version) =>
        `Memory reading is off in the CPersona on the server (version ${version}), but AI apps can use the server. Turn on the setting "CPERSONA_DASHBOARD_REMOTE".`,
      line: "Memory reading is off on the server",
    },
    legacy_server: {
      title: "The memories of this server cannot be shown",
      text: "The CPersona on the server is too old to be shown in CPersona+. AI apps can use it.",
      line: "Cannot be shown because the CPersona version is too old",
    },
    per_subject: {
      title: "The memories of this server cannot be shown",
      text: "CPersona+ cannot show a server that keeps separate records for each user. AI apps can use it.",
      line: "Cannot be shown because each user has separate records",
    },
    unreachable: {
      title: "Cannot connect to the server",
      text: "The server may be stopped, or there may be no network connection.",
      line: "Cannot connect to the server",
    },
    untrusted: {
      title: "Could not verify the server's certificate",
      text: "Not connected because a secure connection could not be confirmed. Contact the server's administrator.",
      line: "Could not verify the server's certificate",
    },
    unknown_remote: {
      title: "The server is not registered",
      text: "The server may have been removed, or it may not be possible to read the list of registered servers.",
      line: "The server is not registered",
    },
    unread_remote: {
      title: "This server cannot be shown",
      text: "The server was registered with a newer version of CPersona+. Update CPersona+ to show it.",
      line: "Cannot be shown until CPersona+ is updated",
    },
    keychain_unavailable: {
      title: "Could not get the sign-in information",
      text: "You cannot sign in because the system's credential store cannot be used.",
      line: "Cannot sign in because the system's credential store cannot be used",
    },
    forbidden: {
      title: "You do not have permission to view the memories",
      text: "The server's administrator needs to allow this app to read the memories.",
      line: "You do not have permission to view the memories",
    },
    other: {
      title: "Could not load the data",
      text: "An error occurred on the server.",
      line: "An error occurred on the server",
    },
  },
};
