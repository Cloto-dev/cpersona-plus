// What the screens say of the remote servers, in English.
import type { Words } from "../index";

export const remotes: Words["remotes"] = {
  side: {
    apps: "AI apps",
    servers: "Remote servers",
    serversLost: "Remote servers (could not load)",
    add: "Add remote server",
  },

  standing: {
    good: "Signed in",
    session: "Signed in (until quit)",
    not_open: "Memory viewing off",
    legacy: "Viewing not supported",
    per_subject: "Viewing not supported",
    expired: "Sign-in expired",
    signed_out: "Signed out",
    unknown: "Sign-in status unknown",
  },

  add: {
    title: "Add remote server",
    lead: "Register a remote server to view its memories and to connect AI apps to it.",
    address: "Server address",
    addressHint:
      "Enter an address that starts with https://. You can leave out /mcp at the end.",
    look: "Check connection",
    looking: "Checking…",
    otherAddress: "Change address",
    label: "Display name (optional)",
    openExisting: "Open server",
  },

  setup: {
    remote: "Connect to a remote CPersona",
  },
  signIn: {
    title: "Sign in to the remote server again",
    host: "Host name",
    hostInScript: "Original characters",
    issuer: "Sign-in server",
    method: "Sign-in method",
    browser: "Browser",
    token: "Access token",
    tokenHint: "The access token you enter is not shown again.",
    noBrowser:
      "This server does not support sign-in in a browser, so only an access token can be used.",
    clientId: "Client ID",
    clientIdHint:
      "Get the client ID from the administrator of the sign-in server.",
    byBrowser: "Sign in with browser",
    registerAgain: "Register again and sign in",
    registerAgainHint:
      'The last sign-in in the browser was not completed. Select "Register again and sign in" only if the sign-in page showed an error.',
    byToken: "Sign in",
    state: "Status",
    waiting: "Waiting for sign-in…",
    waitingHint: "Complete the sign-in in the browser within 5 minutes.",
    checking: "Checking sign-in…",
    cancel: "Cancel",
  },

  server: {
    comma: ", ",
    list: (of) => of.join(", "),
    sentences: (of) => of.join(" "),

    lost: "Could not load the list of remote servers",
    loading: "Loading remote servers…",

    state: "Status",
    checkedAt: (at) => `checked ${at}`,
    auth: "Authentication",
    byBrowser: "Browser (OAuth)",
    byToken: "Access token",
    kept: {
      keychain: "in the system's credential store",
      session: "in the app (until quit)",
    },
    issuer: "Sign-in server",
    clientId: "Client ID",
    version: "CPersona version",
    noVersion: "Not available",
    reads: "Memory viewing",
    canRead: {
      v1: "Supported",
      not_open: "Off in the server's settings",
      legacy: "Not supported (requires CPersona 2.7 or later)",
      per_subject: "Not supported (separate records for each user)",
    },
    mcp: "MCP address",
    copy: "Copy",
    copied: "Copied",
    copyFailed: "Could not copy",
    apps: "AI apps using it",
    noApps: "None",

    notes: {
      expired:
        "Your sign-in has expired. Sign in again to resume memory viewing and AI app connections.",
      signed_out:
        "You are signed out. Sign in again to resume memory viewing and AI app connections.",
      unknown:
        "The system's credential store cannot be read. Unlock it, then check the connection.",
      not_open:
        'Memory viewing is off in the server\'s settings. Turn on "CPERSONA_DASHBOARD_REMOTE".',
      legacy:
        "CPersona+ cannot show the memories because the CPersona on the server is too old.",
      per_subject:
        "The memories cannot be shown because this server keeps separate records for each user.",
      session:
        "The system's credential store cannot be used, so you will be signed out when you quit. AI apps cannot connect to this server.",
    },
    forApps: "AI apps can still connect to this server.",

    ops: {
      open: "Show memories",
      check: "Check again",
      sign_in: "Sign in again",
      sign_out: "Sign out",
      remove: "Remove server",
    },
    doing: {
      check: "Checking…",
      sign_in: "Checking…",
      sign_out: "Signing out…",
      remove: "Removing…",
    },
    checked: "Checked again",
    signedIn: "Signed in",
    removeAsks: (apps) => `This server is in use by ${apps}. Remove it?`,
    removeMeans:
      "These AI apps cannot use memories until you switch them to another connection. The memories on the server are not deleted.",
    removeAgree: "Remove",
  },

  apps: {
    lead: "You can choose what each AI app connects to.",
    here: "This computer",
    gone: "Removed server",
    unread: "Server that cannot be shown",
    // It comes after "Connected, ".
    needsNewer: "but CPersona+ must be updated to show the server",
    apart: (label, address) => `${label} (${address})`,
    choose: (app) => `Connect ${app} to`,
    // It comes after "Connected, ".
    now: (name) => `currently to "${name}"`,
    move: "Switch",
    moveAgree: "Switch",
    moves: (from, to) =>
      `The connection switches from "${from}" to "${to}". Saved memories are neither moved nor deleted.`,
    drops:
      "Additional settings are not carried over. They remain only in the backup of the settings file.",
    endsUndo: 'After switching, "Undo" is not available.',
    restart: (app) => `The change takes effect after ${app} restarts.`,
    openServer: "Open server",
    reasons: {
      unknown_remote:
        "The settings were not changed because the selected server was removed",
      no_relay:
        "The installed CPersona is too old to connect to remote servers",
      sign_in:
        "Memories cannot be used because you are not signed in to the server",
      session_only:
        "AI apps cannot use the sign-in because it could not be saved in the system's credential store",
      gone: "Memories cannot be used because the connected server was removed",
      switch_first:
        'Another CPersona is in use, so select "This computer" and switch to it first',
    },
  },

  details: "Details",

  errors: {
    bad_address: {
      empty: "Enter an address.",
      spaces: "The address contains spaces or line breaks.",
      not_https: "The address must start with https://.",
      user: "The address contains a user name or password. Remove it.",
      query: 'The address contains a part that starts with "?". Remove it.',
      fragment: 'The address contains a part that starts with "#". Remove it.',
      unreadable: "The format of the address is not valid.",
    },
    duplicate: "This server is already registered.",
    unknown_remote: "This server was removed. Add it again to use it.",
    not_cpersona:
      "The server that responded is not a CPersona. Check the address.",
    sends_on:
      "This server redirects to another address. Ask the server's administrator for an address that does not redirect.",
    server_fails: (status) =>
      `An error occurred on the server (HTTP ${status}). Wait a while, then try again.`,
    offline:
      "Could not connect to the server or the sign-in server. Check the network and the address.",
    untrusted:
      "The server's certificate could not be verified. Contact the server's administrator.",
    bad_token:
      "The access token is empty or contains characters that cannot be used. Enter it again.",
    token_refused:
      "The server refused the sign-in. Check the access token or the permissions of the account.",
    no_oauth:
      "This server does not support sign-in in a browser. Sign in with an access token.",
    bad_sign_in_server:
      "There is a problem with the server's information about its sign-in server. Contact the server's administrator.",
    client_id_needed: "This sign-in server requires a client ID.",
    sign_in_refused: {
      byUser:
        "The sign-in was stopped because it was not allowed in the browser.",
      byServer: (error) =>
        `The sign-in server refused the sign-in (${error}). Contact the administrator of the sign-in server.`,
    },
    timed_out: "The sign-in was not completed within 5 minutes. Sign in again.",
    cancelled: "The sign-in was interrupted. Sign in again.",
    no_browser:
      "The browser could not be opened. Check the default browser of the system.",
    auth_expired: "Your sign-in has expired. Sign in again.",
    keychain_unavailable:
      "The system's credential store cannot be used. Unlock it, then try again.",
    list_unusable:
      "The server list file (~/.cpersona/remotes.json) cannot be used. Check its permissions and contents.",
  },
};
