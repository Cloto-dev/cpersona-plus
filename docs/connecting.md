# Connecting AI apps

This page covers how CPersona+ connects AI apps to CPersona, the plugin it installs in two of
them, what it does about a CPersona on a server, and how to switch an AI app from a CPersona
installed another way.

Connecting works in the same way on macOS, Windows and Linux. Where the systems differ, this page says
so. `~` is your user folder, which is `%USERPROFILE%` on Windows.

An AI app's settings list the servers it gets tools from. They are called MCP servers, after the
Model Context Protocol they are reached by, and CPersona is one. Two words are used throughout:

- An **entry** is one such server in the settings: its name, and the command that starts it or the
  address it is at.
- The **launcher** is the program that starts [the CPersona this app
  installed](setup.md#where-the-app-puts-cpersona).

[Words used in these pages](setup.md#words-used-in-these-pages) explains *store* and *service*.
[Privacy and files](privacy.md#the-apps-data-folder) says where the app's **data folder** is on each
system, and what is in it.

## Connecting and disconnecting

「接続」 (Connections) in the side bar opens the screen 「AIアプリとの接続」 (Connections to AI
apps). It has a row for each AI app, with a button to connect it, also named 「接続」, or
「解除」 (Disconnect). 「すべての接続を解除」 (Disconnect all) disconnects every connected one.

Connecting adds one MCP server entry, `cpersona`, to the AI app's own settings. It starts the
launcher by its absolute path and sets `CPERSONA_DB_PATH`, the store to open. It gives CPersona
no other setting. Claude Code and Codex also get [CPersona's plugin](#cpersonas-plugin).

Cursor's entry also gives the launcher the word `stdio`, which changes nothing in CPersona. Cursor
splits a command without arguments at each space in its path, so an entry of the app's that lacks the
word and has such a path does not count as connected. Connecting adds the word to it.

| AI app | How its settings are changed | The settings file |
| --- | --- | --- |
| Claude Code | `claude mcp add` and `remove`, for the user | `~/.claude.json`, or in `CLAUDE_CONFIG_DIR` |
| Codex | `codex mcp add` and `remove` | `~/.codex/config.toml`, or in `CODEX_HOME` |
| Grok Build | `grok mcp add` and `remove`, for the user | `~/.grok/config.toml`, or in `GROK_HOME` |
| Claude Desktop | the file itself | [Depends on the system](#where-claude-desktop-keeps-its-settings) |
| Cursor | the file itself | `~/.cursor/mcp.json` |
| Antigravity | the file itself | `~/.gemini/config/mcp_config.json` |

Disconnecting removes only entries that start CPersona+'s launcher, by its path or by that of a
link to it, and only from the file in the table. The memories stay.

### How the settings are changed

- **Where the table names a command, only that command adds and removes the entry.** The app looks
  for it where it is usually installed and on the `PATH` a terminal opened now has: that of your login
  shell, or on Windows the one in the registry. When it is not found, nothing is changed and the row
  says so.
- **A file the app edits itself is replaced whole.** Every other value stays as it is written, and
  so do the file's permissions, on Windows its access list. The app gives up when another program changed the file meanwhile.
  It never writes a file it cannot read as JSON, and one with comments in it is such a file.
- **After every change the settings are read again**, and the screen shows what they hold.

Two kinds of commands are left alone:

- A `claude` or `codex` installed as a snap. Those packages are not from the makers of the AI apps and
  keep their settings in a home folder of their own.
- A `grok` that does not lead to Grok Build. Debian, Homebrew and npm have other programs of that name.

### Settings folders you moved

`CLAUDE_CONFIG_DIR`, `CODEX_HOME` and `GROK_HOME` move an AI app's settings to another folder. The app
follows the values it was started with itself.

A terminal opened now can have another value: your shell's file sets it and the app was started from
the desktop, or it was set on Windows after the app was started. The AI app's command in your terminal
would then not read what the app writes. So the app does not connect that AI app or switch an entry of
it, and the row says that the place of the settings could not be confirmed. To connect, quit the app and
start it with the same value.

### Where Claude Desktop keeps its settings

The file is `claude_desktop_config.json`. Its folder depends on how Claude Desktop was installed:

| System | The folder |
| --- | --- |
| macOS | `~/Library/Application Support/Claude` |
| Linux, Anthropic's own package | `~/.config/Claude`, or `Claude` in `XDG_CONFIG_HOME` |
| Windows, the `.exe` installer | `%APPDATA%\Claude` |
| Windows, the package (download page, Microsoft Store) | One in `%LOCALAPPDATA%\Claude-Data`. Until Claude Desktop has moved its files there, the package's own copy of `%APPDATA%\Claude`, or that folder itself |

Claude Desktop on Windows can move its files when it starts, so the app looks each time for the file it
reads now. A file in one of the other folders does not count as connected.

**Open the package's Claude Desktop once before you connect it.** Until then it has no folder for its
settings, and the row says so.

Nothing is changed, and the row says so, where the app cannot tell which file Claude Desktop reads:

- on Linux, with a package that is not Anthropic's;
- on Windows, with both packages installed, or with a package beside the `.exe` form when the two read
  different files;
- on Windows, with the Microsoft Store's package before it moved its files, or with `%APPDATA%` on a
  server;
- on Windows and Linux, with a Claude Desktop that a company runs with settings of its own
  (`Claude-3p`).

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

The row says why. These are the reasons:

- **The AI app was not found on this computer.** The row says 「未検出」 (Not found).
- **Its command was not found**, for those that are changed with one.
- **Its settings file cannot be read.**
- **The place of its settings is not known**, because you [moved the
  folder](#settings-folders-you-moved) or because of [how Claude Desktop was
  installed](#where-claude-desktop-keeps-its-settings).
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

Its command writes `config.toml` anew each time it adds or removes an entry. Every setting stays, but
comments in the file are lost. They are in [the copy that is kept
first](#copies-of-your-settings).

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

You can register a CPersona that runs on another computer. The app then shows [its
memories](using.md#memories-on-another-computer), and connects the AI apps of this computer to it.

### Registering a server

1. Under 「接続」 (Connections), press 「リモートを追加」 (Add a remote) in the side list.
2. Enter the server's address and press 「接続を確認」 (Check the connection). It has to begin with
   `https://`. A `/mcp` at its end can be left out.
3. Compare the server and the sign-in server that are shown with those you expect. A host name in
   another script is shown in both of its spellings, as one letter can look like another.
4. Sign in, with the browser or with an access token. If the sign-in server lets no app register itself,
   the screen asks for the client ID that whoever runs it gave you.

The server's own screen then says whether you are signed in, which CPersona it runs and which AI apps
use it. From there you can check it again, sign out or remove it. **Removing takes only the registration
and the sign-in from this computer.** The memories on the server stay. An AI app that is connected to
it has no memory until you choose another place for it, so the app names those first and asks.

[Privacy and files](privacy.md#other-places) says where the sign-in is kept.

### Connecting an AI app to a registered server

With a server registered, the row of each AI app has a list to choose from: 「このPC」 (This PC) or a server.
Choose, and press 「接続」, or 「切り替え」 (Switch) for an AI app that is connected already.

- **No memory is moved or deleted.** The AI app stores and recalls in the place you chose from its next
  start on.
- **The entry holds no address, token or password.** It gives the launcher the words `proxy --remote` and
  the server's id. The CPersona installed here then asks the app for the address and the sign-in, and
  passes the AI app's requests on. So the app's setup has to be finished, with a CPersona from 2.7.0b3
  on. The window need not be open.
- **You have to be signed in**, and the sign-in has to be in your system's place for secrets. One the app
  could keep only until it quits serves no AI app.
- **When the sign-in ends**, the AI app's requests are answered with an error that asks you to sign in
  again in CPersona+. Press 「再ログイン」 (Sign in again) on the server's screen. It asks the server first
  who the sign-in is with, and shows you that.

### An entry you made yourself

An AI app that uses a CPersona on a server through an entry of your own keeps using it: the app adds no
entry beside that one, and neither switches nor removes it. An entry counts as such when both are true:

- It reaches a server over a network, by a URL or through CPersona's relay (`CPERSONA_REMOTE_URL`).
- Its name, or the host or the path of its address, has `cpersona` in it.

An entry that starts another program on this computer does not count as a CPersona because of
such a name, unless the name is exactly `cpersona`.

**A connector of a claude.ai account** is not in the settings of an AI app. The app knows of one only
because Claude Code notes the names of those it has seen in `~/.claude.json`. That note is not
documented, and it does not tell whether the connector is still there.

A connector with `cpersona` in its name therefore has two effects only:

- The setup does not open by itself.
- The memory screens, where they have no memories to show, say that those of such a connector are not
  among them. Register its server to look at them.

The address in such an entry and a connector's name are neither shown nor logged.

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
