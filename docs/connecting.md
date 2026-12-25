# Connecting AI apps

This page covers how CPersona+ connects AI apps to CPersona, the plugin it installs in two of
them, what it does about a CPersona on a server, and how to switch an AI app from a CPersona
installed another way.

Connections work on macOS only so far. On Windows and Linux the rows show what was found and
connect nothing, until the places of the settings have been checked on those systems.

An AI app's settings list the servers it gets tools from. They are called MCP servers, after the
Model Context Protocol they are reached by, and CPersona is one. Two words are used throughout:

- An **entry** is one such server in the settings: its name, and the command that starts it or the
  address it is at.
- The **launcher** is the program that starts [the CPersona this app
  installed](setup.md#where-the-app-puts-cpersona).

[Words used in these pages](setup.md#words-used-in-these-pages) explains *store* and *service*. The
app's **data folder** is `~/Library/Application Support/dev.cloto.cpersona-plus` on macOS.
[Privacy and files](privacy.md#the-apps-data-folder) lists what is in it.

## Connecting and disconnecting

「接続」 (Connections) in the side bar opens the screen 「AIアプリとの接続」 (Connections to AI
apps). It has a row for each AI app, with a button to connect it, also named 「接続」, or
「解除」 (Disconnect). 「すべての接続を解除」 (Disconnect all) disconnects every connected one.

Connecting adds one MCP server entry, `cpersona`, to the AI app's own settings. It starts the
launcher by its absolute path and sets `CPERSONA_DB_PATH`, the store to open. It gives CPersona
no other setting. Claude Code and Codex also get [CPersona's plugin](#cpersonas-plugin).

| AI app | How its settings are changed | The settings file |
| --- | --- | --- |
| Claude Code | `claude mcp add` and `remove`, for the user | `~/.claude.json` |
| Codex | `codex mcp add` and `remove` | `~/.codex/config.toml`, or in `CODEX_HOME` |
| Antigravity | `agy mcp add` and `remove` | `~/.gemini/config/mcp_config.json` |
| Grok Build | `grok mcp add` and `remove`, for the user | `~/.grok/config.toml` |
| Claude Desktop | the file itself | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Cursor | the file itself | `~/.cursor/mcp.json` |

Disconnecting removes only entries that start CPersona+'s launcher, by its path or by that of a
link to it, and only from the file in the table. The memories stay.

### How the settings are changed

- **Where the AI app has a command, only that command adds and removes the entry.** The app looks
  for it where it is usually installed and on the `PATH` of your login shell. When it is not
  found, nothing is changed and the row says so.
- **A file the app edits itself is replaced whole.** Every other value stays as it is written, and
  so do the file's permissions. The app gives up when another program changed the file meanwhile.
  It never writes a file it cannot read as JSON, and one with comments in it is such a file.
- **After every change the settings are read again**, and the screen shows what they hold.

### Copies of your settings

Before every change the app copies the settings file to `settings-copies` in its data folder,
which only you can open. It also copies `~/.claude/settings.json`, where Claude Code notes its
plugins, before it adds or removes the plugin. The last ten copies of each file are kept.

**A copy holds everything the file held, so it can hold other servers' tokens.** The copies are
for you to look into. The app puts one back only when you
[undo a switch](#undoing-a-switch).

### Which store a new entry names

Every entry names a store, because without one CPersona opens a file in whatever folder the AI
app starts it in. The entry names the store you [chose in the setup](setup.md#choosing-the-store).

Without such a choice, or when the existing store you chose is gone, the app takes a store that is
in use or was used before, so that the AI apps share one memory. It is the first of these that there
is:

1. A store that the AI apps' settings name, if its file is there or an entry of CPersona+'s own names
   it: the one whose service runs, or else the last used of them.
2. The store whose service runs, one that a single folder's settings name before others. If no
   settings name it, and CPersona noted another store as used after it with no settings besides its
   path, that other one is taken.
3. A store that the AI apps' settings name although its file is not there.
4. The last store that CPersona noted as used with no settings besides its path, if its file is there.
5. One of CPersona+'s own: `~/.cpersona/memory.db`, or `memory-2.db` and so on when CPersona noted
   other settings for that name.

The screen 「プロセス」 (Processes) lists the store. Look there when an AI app's settings name a
store whose file is gone, for instance because its drive is not connected: the new entry can name
that same path.

Connecting can also begin a new, empty store although one with your records is there. The app says
so and asks before it connects.

### When an AI app cannot be connected

The row says why. On macOS these are the reasons:

- **The AI app was not found on this computer.** The row says 「未検出」 (Not found).
- **Its settings file cannot be read.**
- **The app's setup is not finished, or the CPersona it installed no longer starts.** The row then has
  the button 「セットアップを開く」 (Open the setup). The setup also repairs that CPersona.
- **The AI app already has an entry for a CPersona installed another way.** The app adds none
  beside it, and offers to [switch that entry](#switching-from-another-install) instead.
- **The store is opened with settings the new entry does not carry**, such as `EMBEDDING_MODE`.
  CPersona refuses the clients of a store whose settings differ. 「記録先を変更」 (Change the
  store) lets you choose another store.
- **A CPersona newer than the app's is known to open the store.** It may have changed the store in
  a way the older one does not read.

The app learns of such settings from the AI apps' settings, from CPersona's running services and
from what CPersona noted of the last service of each store. It learns of a newer CPersona from the
first two. It compares the settings inside the app and never shows their values.

A program that is not in the table can have opened a store with such settings too. Once its
service has ended, the store is left to that program unless you chose it in the setup: a new entry
names another store, and the memories in the two are not shared.

### Grok Build

Grok Build may also load the servers in Claude Code's and Cursor's settings. It can then use
CPersona through them while its own row is not connected, and the row says when that can be. For
the same reason it is not connected while one of those two has an entry for a CPersona installed
another way.

## CPersona's plugin

The plugin reminds an agent to use its memory. An agent that only has the memory tools does not
know when to use them, so the plugin has hooks that remind it at the right moments and skills that
say how. It is for Claude Code and Codex.

Connecting one of the two adds the entry first and then installs the plugin. Disconnecting removes
the plugin first and then the entry, so that no hook sends the agent to tools it does not have.

- **When the plugin cannot be installed**, the connection stays. The row says that the plugin is
  missing and offers 「インストール」 (Install).
- **When it cannot be removed**, the connection stays too. One cause is a
  `~/.claude/settings.json` that is not valid JSON: Claude Code removes no plugin then, and the row
  names that file.

### Approving the hooks in Codex

Codex asks you to approve the hooks, and they do nothing until you do. Enter `/hooks` in Codex;
「承認の手順」 (How to approve) in the row shows the steps. The app only reads whether you
approved them.

Codex asks again when any file of a plugin changes, so the app leaves the plugin's files as they
are when CPersona is updated. What the hooks say comes from CPersona and is up to date. The skills
stay those of the CPersona the plugin was installed from. To get newer ones, disconnect both
Claude Code and Codex and connect them again.

### Another CPersona plugin

A marketplace is a source an AI app installs plugins from. A CPersona plugin from another marketplace
than the app's is removed before the app's own is installed, as both would remind the agent. The app
asks first, and does not remove one it did not ask about. One you turned off, or installed for a
single project, is left alone.

### The `agent_id` in Claude Code

CPersona keeps each agent's memories under a name, the `agent_id`. One you gave the
plugin in Claude Code is kept, whichever marketplace the plugin came from. Claude Code drops it
together with the plugin, so the app notes it in `code-agent-id` in its data folder before it removes
one. It gives it to the plugin it installs next, also when you disconnected in between.

There are two exceptions:

- When another CPersona plugin is on as you connect, Claude Code's settings count and not the
  note. With no `agent_id` in them, the new plugin gets none.
- The app does not know of a plugin you used in between and removed or turned off again. It then
  uses the noted `agent_id` all the same.

### Where the plugin comes from

The app writes in no AI app's plugin folder. It keeps a marketplace named `cpersona-plus` in its
own data folder, and has each AI app install from it with that app's own command (`claude plugin`,
`codex plugin`).

The skills are those of the CPersona the app set up. The hooks run `<launcher> hook <event>`, so
they need no Python or `cpersona` on `PATH`. The `/dashboard` command of CPersona's public plugin
is not included, as CPersona's package does not carry it.

## A CPersona on a server

An AI app that uses a CPersona on a server keeps using it: the app adds no entry beside that one,
and neither switches nor removes it. An entry counts as such when both are true:

- It reaches a server over a network, by a URL or through CPersona's relay (`CPERSONA_REMOTE_URL`).
- Its name, or the host or the path of its address, has `cpersona` in it.

An entry that starts another program on this computer does not count as a CPersona because of
such a name, unless the name is exactly `cpersona`.

**A connector of a claude.ai account** is not in the settings of an AI app. The app knows of one only
because Claude Code notes the names of those it has seen in `~/.claude.json`. That note is not
documented, and it does not tell whether the connector is still there.

A connector with `cpersona` in its name therefore has two effects only:

- The setup does not open by itself.
- The memory screens say that they cannot show the memories of such a CPersona, if you use one.

Neither a server's address nor a connector's name is shown or logged.

## Switching from another install

An AI app can already start a CPersona from `uvx`, `pipx`, `pip` or a source checkout. Its row then
offers 「切り替え」 (Switch), which has that entry start the app's own CPersona.

1. Press 「切り替え」. The app shows the entry's name, the CPersona version before and after, the
   store, and the names of the settings the entry keeps. Nothing is written yet.
2. Agree with 「切り替える」.
3. Restart the AI app. The switch takes effect then.

An AI app with several such entries is offered one after the other. A switch does not install
[the plugin](#cpersonas-plugin); the rows of Claude Code and Codex offer it afterwards.

**Only that AI app is switched.** Others that use the same store go on starting the CPersona they
have, and the app names them before you agree. Switch them too, because two versions of CPersona
may not read the store in the same way.

### What a switch changes

A switch replaces the command and the arguments of that one entry. Its name, its store, its
settings and every other byte of the file stay as they are. The other CPersona stays installed and
is not stopped: if a service of it runs, CPersona's own rule replaces it when the AI app next
starts CPersona.

The app edits the settings file itself here, also for the AI apps that have a command. Such a
command writes a whole entry: it would have to be given your API keys as arguments, which other
programs can read, and it would drop the rest of the entry.

### When a switch is not offered

The row of an AI app that is not connected says why. The reasons are:

- **The app's setup is not finished.**
- **The entry reaches a server** over a network, or names one in `CPERSONA_REMOTE_URL`.
- **The entry is turned off** (`enabled = false` or `"disabled": true`).
- **Only a folder's own settings hold the entry.**
- **The entry does not tell the store, all of its settings or how CPersona is started.** That is
  one that goes through `ssh`, `docker` or a script, names a path relative to a folder, gives a
  setting as a variable (`${MY_KEY}`), or takes settings from another file.
- **The clients of the store cannot be compared.** Another entry that gives the path of the same
  store does not tell its settings, or a settings file in the table above names a store and cannot
  be read.
- **Another client of the store gives CPersona other settings than the entry does.** CPersona would
  refuse one of the two. The app tells by the same signs as
  [for connecting](#when-an-ai-app-cannot-be-connected).
- **A CPersona newer than the app's is known to open the store.** It may have changed the store in
  a way the older one does not read.

When the entry does not name its CPersona version, the app asks that install's own Python once you
press 「切り替え」. It asks `uvx` without the network. When there is no answer, nothing is switched.

### Clients the app cannot see

**The app cannot compare every client of the store, and says so before you agree.** It compares the
entries that give the store's whole path. It does not see a client that

- gives the path with a `~` or a variable such as `$HOME`, or leaves it to a script;
- is in a project's `.mcp.json` that cannot be read;
- is in a project's `.mcp.json` in a folder macOS guards, such as Desktop or Documents. The app does
  not read those, so that macOS does not ask you for access.

The app knows of such a client only when CPersona's service ran for it. If you have one, give it the
same settings as the entry you switch, or CPersona can refuse one of the two.

### Undoing a switch

「元に戻す」 (Undo) puts back the copy of the whole settings file.

**Undoing brings back the CPersona you had, and an older one may misread a store that a newer one
has used.**

It is offered only while all of these hold:

- Nothing in the file has changed since the switch. Claude Code keeps more than settings in its
  file and changes it often, so there a switch can usually not be undone this way. The copy stays
  for you to look into.
- The app's plugin was not added to that AI app since, as its hooks would stay behind.
- Claude Code's settings of its plugins can be read, as they may hold the plugin.

Disconnecting removes a switched entry like one the app added, with its settings. The switch cannot
be undone after that.
