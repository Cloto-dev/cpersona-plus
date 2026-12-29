# Privacy and files

This page covers what CPersona+ and CPersona communicate with outside your computer, which files they
keep on it, and what deletes those files.

Your memories stay on this computer unless you or an AI app send them elsewhere. No usage data and no
crash report is sent.

## What communicates with the outside

**Settings** → **External communication** lists the first seven of these. The last two are not in that
list.

| What | When | With whom | What is sent |
| --- | --- | --- | --- |
| Installing CPersona | In a setup, a repair or an update | Python from `releases.astral.sh` or GitHub, the packages from `files.pythonhosted.org` | The requests for the files |
| The embedding model | Only after you agreed to it | The host the app names before you agree, `huggingface.co`, and the file servers under `hf.co` it sends the download on to | The requests for the files, about 0.6 GB in all |
| An embedding server elsewhere | Only when a store's settings name one | That server | The text of records and of searches |
| A CPersona server on another computer | Only when you registered it: as you sign in, while you look at [its memories](using.md#memories-on-another-computer), and as an AI app you connected to it uses it | That server, and the sign-in server it names | Your sign-in, which records are asked for, and the text of searches; from an AI app also what it stores |
| The links to the source code and to the pages to report a problem on and to download the app from | When you press one | GitHub, or `cpersona.cloto.dev` for the download page, in your browser | Nothing by the app itself |
| Looking for a newer version of CPersona+ | Once a day while that is on, and when you ask for it | `updates.cloto.dev`, and GitHub, which it sends the request on to | The same request for everyone. It names `cpersona-plus`, and neither the version you have nor your system. As with any request, they see your IP address |
| Downloading that version | Only after you agreed to it | GitHub | The request for the file, whose name tells the version and the system it is for |
| CPersona's check for updates | As a CPersona from another install starts, or one whose settings turn the check on, at most once a day | PyPI (`pypi.org`) | The request for the list of CPersona's versions |
| The AI apps | As you use them, and when CPersona+ runs their commands to connect them | Their makers | What each AI app sends, which can include the memories it recalled |

- **The CPersona the app installs does not check for updates**, from 2.7.0b2 on. The app decides which
  version it installs.
- **A newer version of the app goes in only when its signature is right.** The app holds the public key
  it checks that with. The signature also names the version, so an older file cannot be passed off as a
  new one. The app looks and downloads over HTTPS alone, and through the proxy that your system or the
  environment names. A build you make from the source names no address, and never looks.
- **ONNX Runtime, which runs the embedding model, is kept from sending usage data.** By itself it sends
  some to Microsoft. CPersona turns that off in the embedding server it starts.
- **The app and CPersona's service talk inside this computer**, over an address that other computers
  cannot reach (`127.0.0.1`).
- **A registered server is reached over HTTPS alone**, and its certificate has to be one your system
  trusts. When you sign in with the browser, you do so on the sign-in server's own page, and the app
  never has your password. Where that server lets apps register themselves, the app does, as
  `CPersona+`. What the app reads from a server it shows and does not keep, but for where the points of
  its graph are, by the records' numbers.
- **A problem is reported by you.** **Report a problem** in the settings makes a summary for you to read
  and copy. It holds versions, states, the connected AI apps and the stores' paths, but no text of a
  memory and not your user name, and it is not sent.

The app also looks into the AI apps' settings and, for one feature, into their instructions. What it
reads there is not sent. Of the values in those settings it shows only the store's path. [Connecting
AI apps](connecting.md) and [the tools AI apps are shown](using.md#the-tools-ai-apps-are-shown) say what
it looks for.

## Where your memories are

A store is one database file. A new one is `~/.cpersona/memory.db`, or `memory-2.db` and so on when that
name is taken. A store you had before stays where it was. **Settings** → **CPersona** shows the path of
yours.

CPersona keeps more files beside a store. Their names begin with the store's, except for
`update-check.json`.

| File | What it holds |
| --- | --- |
| `memory.db` | The memories |
| `memory.db-wal`, `memory.db-shm` | The newest changes, while the store is open. They belong to the store: copy them with it |
| `memory.db.recall-log.db` | The history: what was written to the store, without the text of any record, and [recorded recalls](using.md#whether-recalls-are-recorded) with the texts of the questions, when that is on |
| `memory.db.calibration.json`, also with `.before-…` or `.lock` at the end | How close a match has to be to be found, and earlier versions of that. The `.lock` is empty |
| `memory.db.tool-surface.json`, and the same with `.lock` at the end | Which list of tools the store shows. The `.lock` is empty |
| `memory.db.blocks.blockindex` | An index that speeds up the search, made from the store |
| `update-check.json` | The answer to the last check for updates, where a CPersona made one |

Other files can be there when you use parts of CPersona that this app does not, such as its dashboard
or the index files you build with its commands.

## CPersona's own folders

These are in your home folder on every system. `~` is `%USERPROFILE%` on Windows.

| Path | What it holds |
| --- | --- |
| `~/.cpersona/stores.json` | The last 20 stores used: their paths, when they were used, and the settings their services ran with. **Those can include API keys** |
| `~/.cpersona/services/` | For each store's service: how to reach it, with the token that opens it (`.json`, while it runs), two files that only mark that it runs or starts (`.alive`, `.lock`), its log (`.log`), and a mark that you stopped it (`.hold`). On macOS also a folder (`.log.start.…`) for the moment of a start, with the settings the service gets. **Those can include API keys** |
| `~/.cpersona/remotes.json` | The servers you registered: their names and addresses, and for a sign-in with the browser who that is with and the app's id there. **It has no token and no password.** CPersona reads it for the AI apps connected to a server. `remote-….lock` beside it holds no secret either: a number that goes up with each new sign-in and most renewals, when a renewal was sent that got no answer, and whether you came back from the last sign-in in the browser and the sign-in server still knows the app |
| `~/.cpersona/operating-context.toml` | Instructions for AI apps, only if you wrote this file. CPersona reads it |
| `~/.cembedding/models/bge-m3-int8/` | The embedding model and the note that you agreed to it. A download that was cut short is there too (`.part`) |
| `~/.cembedding/service.*` | The same for the embedding server as `services/` has for a store's service |

- CPersona creates its files so that only your account can open them, on systems where a file's mode
  decides that, such as macOS and Linux.
- `CPERSONA_SERVICE_DIR` and `CPERSONA_DASHBOARD_STORES_PATH` move the first two. The app looks where
  they say.
- On macOS CPersona has `launchd`, the part of the system that starts programs, start its services, so
  that they do not end with the app that needed them. It writes nothing to `~/Library/LaunchAgents`, and
  nothing starts at login.
- When the program that starts a service is itself ended just then, the `.log.start.…` folder stays until
  the next start of that service.

## The app's data folder

| System | Data folder |
| --- | --- |
| macOS | `~/Library/Application Support/dev.cloto.cpersona-plus` |
| Windows | `%LOCALAPPDATA%\dev.cloto.cpersona-plus` |
| Linux | `~/.local/share/dev.cloto.cpersona-plus` |

| In that folder | What it holds |
| --- | --- |
| `bin/cpersona` (`bin\cpersona.exe` on Windows) | The launcher the AI apps start CPersona with |
| `runtime/<version>-<number>/` | An installed CPersona with its own Python |
| `runtime/cache/`, `runtime/checks/`, `runtime/setup.lock` | What a setup downloads and uses while it runs |
| `settings.json` | The store and the language you chose, whether the icon is hidden, which copy of the app starts at login, whether the app looks for newer versions of itself, when it last did and what the answer was where that named a newer one, and since when that has failed |
| `update.json` | Only while the app is being updated: from which version to which. The next start reads and deletes it |
| `settings-copies/` | Copies of the AI apps' settings files from before each change. **They can hold other servers' tokens.** Only you can open the folder |
| `marketplace/` | [CPersona's plugin](connecting.md#cpersonas-plugin), from which Claude Code and Codex install it |
| `code-agent-id` | The `agent_id`, the name an agent's memories are kept under, from a plugin that was removed from Claude Code. The next plugin gets it |

## Other places

| What | macOS | Windows | Linux |
| --- | --- | --- | --- |
| What the window remembers: the agents' icons, the graph view's layout and limit, whose memories are shown, how far the setup came, and, while a new language is loaded, a memory you had begun to write | `~/Library/WebKit/dev.cloto.cpersona-plus` | `EBWebView` in the data folder | In the data folder |
| The window's cache | `~/Library/Caches/dev.cloto.cpersona-plus` | `EBWebView` in the data folder | In the data folder |
| The system's preferences for the app | `~/Library/Preferences/dev.cloto.cpersona-plus.plist` | | |
| The sign-ins to the servers you registered, with their tokens | The keychain, as `dev.cloto.cpersona-plus` | The Credential Manager, under the same name | The keyring that answers for the Secret Service |
| [Starting at login](using.md#starting-at-login-and-hiding-the-icon), if you turned it on | `~/Library/LaunchAgents/CPersona+.plist` | A value `CPersona+` in the registry's `Run` key of your account | `~/.config/autostart/CPersona+.desktop` |
| [The `cpersona` command](setup.md#the-cpersona-command-in-a-terminal), if you added it | A link in a folder on your `PATH` | The launcher's folder in your own `Path` | A link in a folder on your `PATH` |

- **The AI apps' own settings** get the entry for CPersona. [Connecting AI apps](connecting.md) lists
  those files. Claude Code and Codex also keep the plugin they installed in folders of their own.
- **Another program that runs under your account can get at the servers too.** An AI app has no
  sign-in of its own, so CPersona asks the app's program for an access token when it needs one, and any
  program of yours can ask in the same way. It gets a token for as long as that lasts, and one that you
  entered yourself may not end at all. What renews a sign-in with the browser is not given out.
- **Where the system's place for secrets cannot be used**, as on a Linux desktop without a keyring, the
  app keeps a sign-in in its own memory until you quit it, and writes it to no file.
- **For a moment, while it writes a file**, the app has a temporary one beside it, with `.tmp` or
  `.new` in its name. On macOS there is also a socket in `/tmp` while the app runs, by which a second
  start finds the first.
- **While the app is updated**, the old and the new one are in the system's folder for temporary files,
  or beside the app. On Windows the downloaded installer stays in the first until that is cleared.
- **The app writes no log file.**

## What deletes what

Nothing in the app deletes a store or a memory. An AI app can delete memories with CPersona's tools.

| What you do | What is deleted | What stays |
| --- | --- | --- |
| Disconnect an AI app | Its entry for CPersona and the plugin; with the last of Claude Code and Codex, `marketplace/` | The stores, the installed CPersona, the copies of the settings |
| **Delete the recall log** | Every recorded recall of the store | The memories and the history of what was written |
| Sign out of a server you registered | The sign-in to it on this computer | The server in the list, and its memories |
| Remove a server you registered | Its entry in `remotes.json`, its `remote-….lock`, the sign-in to it, and where the points of its graph were | The memories on it |
| Remove the `cpersona` command in the settings | The link, or the folder in `Path` | The installed CPersona |
| Turn off **Start at login** | The entry in the system's place | |
| `cpersona embedding remove` in a terminal | The embedding model and your agreement | The embeddings in the stores |

These go by themselves:

- **Settings copies**: the last ten of each file are kept, and an older one while an entry can still come
  back from it.
- **Older versions of CPersona**: an update keeps the new one, the one before it, and any that a
  program still runs. The download cache goes when a setup succeeds.
- **`code-agent-id`**: when the next plugin has the `agent_id`.
- **The history**: only the newest are kept, 5,000 of what was written and 200 of the recorded recalls,
  unless CPersona is set to keep more or fewer recalls.
- **A service's log**: it starts afresh at a start when it is larger than 5 MiB.
- **A service's `.json`**: when the service ends.

### Removing everything

The app has no button for this. Disconnect the AI apps first, because their entries start the launcher
in the data folder.

1. Press **Disconnect all** on the screen **AI app connections**.
2. Remove the servers you registered, if there are any. That takes the sign-ins to them out of the
   system's place for secrets.
3. In the settings, turn off **Start at login** and remove the `cpersona` command, if you use them.
4. Quit the AI apps and pause the services and CEmbedding on the screen **Processes**, then quit
   CPersona+.
5. Delete the app and [its data folder](#the-apps-data-folder). On Windows, uninstalling the app does
   both when you tick the box about the application data. On macOS, also delete the three places
   in `~/Library/WebKit`, `~/Library/Caches` and `~/Library/Preferences` that the table under [Other
   places](#other-places) names. Leave the AI apps' own settings files: step 1 took the app's entries
   out of them.
6. Delete `~/.cembedding` if nothing else uses it.
7. **Only if you want to lose the memories too**, delete the stores and `~/.cpersona`. This cannot be
   undone. An install of CPersona that is not the app's uses the same folder.