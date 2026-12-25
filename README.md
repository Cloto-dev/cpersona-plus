# CPersona+

A desktop app for [CPersona](https://github.com/Cloto-dev/CPersona), local memory
for AI agents over MCP. It is for people who use AI apps but not a command line:
the app sets CPersona up, connects it to the AI apps on the computer, and shows
what it remembers.

**Status: early development.** There is no release yet.

## How it relates to CPersona

CPersona is the memory server, and it works without this app: it can be
installed with `pip` or `uvx`. The app is designed not to open the memory store
itself. It will talk to CPersona's local service through the versioned HTTP API
(`/api/v1`) and the `cpersona service` commands, and each release of the app
will name the CPersona version it was tested against.

## How the app sets CPersona up

The app carries [uv](https://github.com/astral-sh/uv) and two files,
[`src-tauri/runtime/pyproject.toml`](src-tauri/runtime/pyproject.toml), which
names the exact CPersona and Python versions, and `uv.lock`, which pins every
package with its hash. On first run uv installs that Python and those packages
into the app's own data folder (`~/Library/Application Support/dev.cloto.cpersona-plus`
on macOS, `%LOCALAPPDATA%\dev.cloto.cpersona-plus` on Windows,
`~/.local/share/dev.cloto.cpersona-plus` on Linux). Nothing is built from
source, and nothing is written to the user's own uv or Python folders.

The app then writes a launcher, `bin/cpersona` (`bin\cpersona.exe` on Windows)
in that folder. Its path never changes, so AI apps' settings can point to it. A
setup builds each version in a folder of its own beside the one in use, checks
that it starts, and switches the launcher last, so it can be run again after it
stops at any point; the version before is kept for AI apps still running it.
When the installed CPersona is older than the one this app comes with, a button in the
app's side bar replaces it and restarts the service of your store, unless you keep that
stopped or it is in the middle of a request; the older one works until then, and keeps running in the AI apps that are open.
A setup does not replace a newer CPersona, set up by a newer copy of the app,
unless it is asked to move CPersona back: the newer version may have changed
the store in a way the older one does not read.

On a computer with no CPersona the window opens on four steps: the store, the
embedding model, the AI apps to connect, and the installation, which shows each part
with the amounts the programs report and none where they report none. A part that
fails stops there with its reason until it is tried again, and a part this build or
the installed CPersona cannot do is marked so and skipped. A setup goes on with the
window closed. If the app is quit in the middle it goes on at the next start, but one
that had stopped waits for the user. The steps can be left at any time, and do not come
back by themselves after that; a button in the app's side bar opens them again. They are
also only offered by that button where an AI app already has an entry for CPersona, one
[on a server](#a-cpersona-on-a-server) included, or a service runs.

The setup connects the AI apps as the app's own screen does, with
[CPersona's plugin](#cpersonas-plugin) where one belongs to it. When only the plugin
cannot be installed, the setup goes on and says so.

Where a store is there already, the first step lets you choose between it and a new, empty
one, and has the one that is there chosen at first. That is one the AI apps' settings name,
the one whose service runs or else the last used of them; with none, the store of the
service that runs, or one that CPersona noted as used after it unless some setting names the
one that runs; else the last one CPersona noted, if it was used with no settings besides its
path. A new store never takes the path of a file that exists: it is
`~/.cpersona/memory.db`, or the next free name, `memory-2.db` and so on. Where no store is
found, there is nothing to choose, and the step shows the new one's path, which then counts
as your choice.

Your choice is kept in `settings.json` in the app's data folder as you go on from that
step, and comes before everything the app would tell from the computer: the setup, also one
that goes on after a restart, the service it starts and the AI apps connected later all use
the store you chose. A store that was there before counts only while its file is there;
once it is moved or deleted, the app goes by the computer again. You can go back and choose
the other one until the setup runs, and again after it failed: it then offers the same two
stores, also when an AI app has made the new one meanwhile. An AI app that is connected
already is not moved, whether CPersona+ connected it or it starts another install: it goes
on using the store its settings name. Under the store you choose, the step names the AI
apps whose settings name another one, as they do not share memories with it. Once the
setup is done, the settings for CPersona open these steps again to choose another store, and so
does the screen that connects the AI apps where the settings of the store you chose keep an
app from being connected. Leaving the steps before the installation goes back to the store
you had.

Whether the setup offers [the embedding model](#the-embedding-model) follows from what this
build of the app installs. The app gives a store only its path. CPersona gives the records
of such a store vectors, for a search by meaning, when the `cembedding` package is installed
beside it and you agreed to the model. The app looks for that package in its own `uv.lock`:

- When the lock has it, the step names the model, and shows its size and the host it comes
  from as soon as there is a CPersona to say them. Nothing is downloaded before you agree
  with both in view: at that step, or during the setup when CPersona is only installed then.
  You can go on without it at both places, and download it from the settings later.
- When the lock does not have it, as with 2.7.0b1, which the app installs now, the step says
  that the setup leaves the model out, and that the store is searched by keyword. It
  downloads nothing.

A store that gets other settings from another install, an entry
[switched from one](#switching-from-another-install) or a running service is searched as
those have it, so the setup offers no model for it either.

The last part starts the store's service with `cpersona service start`, which prefers
the settings its last service had to the ones it is given, and CPersona refuses an AI
app whose settings differ from the running service's. So the setup starts one only when
it is sure to run with nothing but the path, as the apps the setup connects do.
Otherwise the start is left to the first AI app that uses the store, as it is with a
CPersona that has no such command. A store you
[keep stopped](#stopping-and-starting-the-service) is not started: starting it would lift
the hold.

## Stopping and starting the service

The process screen lists the store you [chose in the setup](#how-the-app-sets-cpersona-up),
the stores whose service runs, those the AI apps' settings name and those kept stopped. The
menu bar icon stands for the one you chose. For each it offers to pause the service, which starts again
when an AI app next uses memory, to stop it until it is started, and to start it. A pause
is the service's own stop request. Keeping a service stopped and starting it are
`cpersona service hold` and `cpersona service start`, run with the CPersona the app set
up; neither is offered while that version does not have the commands, and a service starts
with the settings noted for its store, never the app's. A store without such settings can
be neither started nor stopped from the app. Where the service cannot be started, the
screen says why, and opens the setup if that helps. A store that only AI apps with a CPersona
before 2.7 use is said to be not started rather than waiting, as such a version has no
service to start; one that is not known is not called old. An entry that is turned off in
an AI app's settings names no store here. An AI app that uses an older
CPersona, one that does not know the hold, still starts a stopped service, while the AI
apps that use a newer one are still refused it. The screen then says so, and starting the
service from it lifts the hold.

The embedding server on this computer, one for all of the user's stores, has a row of its
own once one has run or while it is kept stopped, with the same buttons. A pause lasts until
the next client that needs embeddings starts it, which CPersona 2.7.0b1 does not do yet. The
server is not paused while a service is having vectors made, or runs and does not say whether
it is. Stopped until it is started, it leaves every store searched by keyword alone, and
new memories without their embedding, so the app asks before it does that. Stopping and
starting it are `cpersona embedding hold` and `cpersona embedding start`, and neither is
offered while the CPersona the app set up does not have them, as 2.7.0b1 does not.

While a service or the embedding server runs, its row says how much memory it takes: the
number the system's own monitor has for it, or the nearest the system tells without further
rights. It is read from the system together with the state, and the service is not asked.

Under a store's service the screen also says whether its records have their embeddings,
the vectors a search by meaning needs: how many lack one, and whether CPersona is making
them. A button has the missing ones made now, through the service's repair route; the
service finishes that also when the app quits. The row shows only once the store's
CPersona has told of its embeddings, which 2.7.0b1, the version the app installs now, does
not. A tag beside the model's name says that another computer makes them, as the store's
settings have it; the app neither stops nor starts a server there. The question counts as
use of the service, so it is asked when the store is shown, when its service starts or
stops, when the embedding server is stopped until it is started or is started again, when
the window gets the focus and after a press. It is repeated only while embeddings are
being made or while the service is too busy to answer, and while CPersona waits for the
embedding server: for twenty seconds after that was started, and then up to four times
within nine minutes. After a longer outage the row can be out of date until the window gets
the focus again.

## When no service answers

The memory screens read from CPersona's service: that of the store you
[chose in the setup](#how-the-app-sets-cpersona-up) and no other, or before a choice the one
found last. When it does not answer, they say why as far as the app can tell, and offer what helps:

- The store is kept stopped or is paused: a button starts its service. For one kept stopped
  while the app's CPersona is not set up or no longer starts, the setup is offered instead.
- The AI apps start a CPersona of another install whose settings name a version before 2.7,
  which has no local service, or for whose store no service was ever noted: the setup, and
  the screen that [switches the install](#switching-from-another-install).
- The AI apps use [a CPersona on a server](#a-cpersona-on-a-server) and none here: this
  version of the app cannot show its memories, and the AI apps go on using it.
- The app's CPersona is not set up, or no longer starts, and there is no other: the setup,
  which also repairs it.

When none of these is known to be so, they say that the service starts when a connected AI
app uses memory. A version that is not known is not called old. The app looks when the
screen opens and after a start, and once more when the CPersona it set up had not yet said
what it can do. Looking does not count as use of a service.

## The state of the store

This screen shows what CPersona's own check finds wrong with the store, the worst first, and
under it the facts of the store: how many records it has and how many lack their embedding,
its files, and what a calibration measured. The check only reads. It goes through the whole
store, so it runs once when the screen is first opened after the window was, and then when
you ask for it; until then the screen shows the last answer with its time. CPersona gives a
check up after two minutes, and the screen then says that it failed, as it does each time for
a store that takes longer. Where CPersona does not say how many records a finding is about,
neither does the screen. A finding of a newer CPersona that the app has no name for is shown
by CPersona's own. Nothing is repaired from this screen: where records lack their embedding,
a button opens the process screen.

## The embedding model

CPersona searches memories by meaning with an embedding model of about 0.6 GB. Neither
CPersona nor the app downloads it until you agree to it in the app, which names the host
and the size first. The app runs CPersona's own command for this, `cpersona embedding`:
the command knows the files, where they come from and their hashes, and keeps them in one
folder for the user, whatever the store. A download that stops, as it does when the app
quits, continues from there the next time. The settings show whether the files are in
place and can check them whole again. When the installed CPersona does not have the
command, they say so and offer nothing.

## The tools AI apps are shown

CPersona can show AI apps a short list of its tools instead of all of them, and the
settings let you choose for a store. An AI app whose own settings name a list
(`CPERSONA_TOOL_SURFACE`) gets that one instead. An AI app can call by name only what the list shows,
so instructions you wrote for it that call another tool by name stop working with the short
list. Before that change, and while the short list is in use, the app looks for such names
in the instructions that Claude Code, Codex, Antigravity and Grok Build load in every
project, and says in which app's file they are. It takes the names from CPersona itself.
It reads those files on this computer only and keeps and sends nothing of them. It does not
look at files they import, at further rules files, or at a project's own instructions.

## Whether recalls are recorded

The history shows what was written to a store. What was asked of it is there only when the
store records its recalls, which is off at first, as the text of each question is kept with
them in the store. The settings turn it on and off for a store, where its CPersona has that
choice, and say that the questions are kept and how many of the newest. Turning it off adds
no more and leaves those that are there. Where `CPERSONA_RECALL_LOG` is set for CPersona,
that decides. The settings then show whether recalls are recorded and that they cannot
change it, and not how many of the newest are kept.

The recalls a store has kept can be deleted there too, the questions' texts with them, where
its CPersona can do that. The "…" menu of the same row has it while there are any, also when
the recording is off or `CPERSONA_RECALL_LOG` decides it. Where the row had nothing to put
in a menu, it gets one when the settings are opened again. All of the recalls are deleted at
once, those of every AI app that uses the store, after the app counted them again and asked
with that number, and they cannot be brought back. The memories and the history of what was
written stay.

## How the app connects AI apps

Connecting an AI app adds one MCP server entry, `cpersona`, to that app's own settings.
The entry holds the launcher's absolute path and `CPERSONA_DB_PATH`, the store to open, and
nothing else. Cursor's also gives the launcher the word `stdio`, which changes nothing in
CPersona: Cursor splits a command without arguments at each space in its path. An entry of
the app's that lacks the word and would be split so does not count as connected, and
connecting adds the word to it. Every entry names a store, because without one CPersona
opens a file in whatever folder the AI app starts it in. Claude Code and Codex also get
[CPersona's plugin](#cpersonas-plugin).

The store is the one you [chose in the setup](#how-the-app-sets-cpersona-up). When the
existing store you chose is gone, the app takes one that is
in use or was used before, so that the AI apps share one memory, and names one of its own
in `~/.cpersona` only when it finds none to take. The comment on `store_to_name` in
[`write.rs`](src-tauri/src/connections/write.rs) gives the exact order. The process screen
lists the store. Look there when an AI app's settings name a
store whose file is gone, on a drive that is not connected for instance: the new entry can
name that same path.

| AI app | How its settings are changed | The settings file |
| --- | --- | --- |
| Claude Code | `claude mcp add` and `remove`, for the user | `~/.claude.json`, or in `CLAUDE_CONFIG_DIR` |
| Codex | `codex mcp add` and `remove` | `~/.codex/config.toml`, or in `CODEX_HOME` |
| Antigravity | `agy mcp add` and `remove` | `~/.gemini/config/mcp_config.json` |
| Grok Build | `grok mcp add` and `remove`, for the user | `~/.grok/config.toml`, or in `GROK_HOME` |
| Claude Desktop | the file itself | [depends on the system](#where-claude-desktop-keeps-its-settings) |
| Cursor | the file itself | `~/.cursor/mcp.json` |

On Windows `~` is your user folder (`%USERPROFILE%`).

`CLAUDE_CONFIG_DIR`, `CODEX_HOME` and `GROK_HOME` count as the app itself was started with
them. When a terminal opened now has another folder in one of them (your shell's file sets
it and the app was started from the desktop, or it was set on Windows after the app was
started), that AI app is not connected and no entry of it is switched, as its command in
your terminal would not read what was written. The row then says that the place of the
settings could not be confirmed. Quit the app and start it with the same value to connect.

Grok Build's command writes `config.toml` anew each time it adds or removes an entry: every
setting stays, but comments in the file are lost. They are in the copy that is kept first.

The entry is added and removed only through the AI app's own command where it has one. The
command is looked for where it is usually installed and on the `PATH` a terminal opened now
has: that of your login shell, or on Windows the one in the registry. When it is not found,
nothing is changed and the row says so. A `claude` or `codex` installed as a snap is not
used: those packages are not from the apps' makers and keep their settings in a home folder
of their own. Neither is a `grok` in a shared folder that does not lead to Grok Build, as
Debian and Homebrew have another program of that name. A file the app edits itself keeps
every other value as it is written and its permissions (on Windows its access list), and is
replaced whole. The app gives up when another program changed the file meanwhile, and never
writes a file it cannot read as JSON, comments in it included. After every change the
settings are read again, and the screen shows what they hold.

Disconnecting removes only entries that start this app's launcher, by its path or by that of
a link to it, from the settings file in the table. An app that already starts a CPersona
installed another way is not connected beside it: its row says so, and offers to
[switch that entry](#switching-from-another-install) instead. Neither is one whose store
is opened with settings the entry does not carry (`EMBEDDING_MODE`, for one), as CPersona
refuses the clients of a store whose settings differ; nor one whose store a CPersona newer
than the app's is known to open, as for a switch. The app knows of those from the
settings files above, from CPersona's running services and from what CPersona noted of the
last one of each store; it compares the settings inside the app and never shows their
values. When only a program that is not in the table opened a store with such settings and
its service has ended, the store is left to that program: an entry then names another one,
and the memories in the two are not shared. When connecting would begin a new
store although one with your records is there, the app says so and asks before it connects.

Before every change the settings file is copied to `settings-copies` in the app's data
folder, which only you can open. **A copy holds everything the file held, so it can hold
other servers' tokens.** `~/.claude/settings.json`, where Claude Code notes its plugins, is
copied too before the plugin is added or removed. The last ten of each file are kept. They
are for you to look into; the app puts one back only when you undo a switch.

Grok Build may also load the servers in Claude Code's and Cursor's settings, so it can use
CPersona through them while its own row is not connected; the row says when that can be.

### Where Claude Desktop keeps its settings

The file is `claude_desktop_config.json`, in a folder that depends on how Claude Desktop
was installed:

| System | The folder |
| --- | --- |
| macOS | `~/Library/Application Support/Claude` |
| Linux, Anthropic's own package | `~/.config/Claude`, or `Claude` in `XDG_CONFIG_HOME` |
| Windows, the `.exe` installer | `%APPDATA%\Claude` |
| Windows, the package (download page, Microsoft Store) | one in `%LOCALAPPDATA%\Claude-Data`; until Claude Desktop has moved its files there, the package's own copy of `%APPDATA%\Claude`, or that folder itself |

On Windows the app looks for the file Claude Desktop reads now each time, as it can move
them when it starts. A file in one of the other folders is not read by it and does not
count as connected. Open the package's Claude Desktop once before you connect it: until
then it has no folder for its settings, and the row says so.

Nothing is changed, and the row says so, where it cannot be told which file is read: on
Linux with a package that is not Anthropic's, and on Windows with both packages installed,
with a package beside the `.exe` form when the two read different files, with the Microsoft
Store's before it moved its files, or with `%APPDATA%` on a server. The same goes for a
Claude Desktop that a company runs with settings of its own (`Claude-3p`), on both systems.

### CPersona's plugin

An agent with the memory tools alone does not know when to use them. CPersona's plugin for
Claude Code and Codex has hooks that remind it at the right moments, and skills that say
how. Connecting one of the two installs the plugin after the entry was added, and
disconnecting removes it before the entry goes. When it cannot be installed, the connection
stays, and the row says that the plugin is missing and offers to install it. When it cannot
be removed, the connection stays too, so that no hook sends the agent to tools it does not
have. That is so when `~/.claude/settings.json` is not valid JSON, for one: Claude Code
then removes no plugin, and the row names that file.

The app writes no AI app's plugin folder. It keeps a marketplace named `cpersona-plus` in
its own data folder and has each app install from it with that app's own command
(`claude plugin`, `codex plugin`). The skills are those of the CPersona it set up, and the
hooks run `<launcher> hook <event>`, so they need no Python or `cpersona` on `PATH`. The
`/dashboard` command of CPersona's public plugin is not in it, as CPersona's package does
not carry that command.

- **Codex asks you to approve the hooks.** They do nothing until you do, with `/hooks` in
  Codex; the app only reads whether you did. Codex asks again when any file of a plugin
  changes, so the app leaves the plugin's files as they are when CPersona is updated. What
  the hooks say comes from CPersona and is up to date; the skills stay those of the
  CPersona the plugin was installed from. Disconnect both apps and connect them again to
  get newer ones.
- **A CPersona plugin from another marketplace is removed first**, as both would remind the
  agent; the app asks before it does, and one it did not ask about is not removed.
  One you turned off, or installed for a single project, is left alone.
- **An `agent_id` you gave the plugin in Claude Code is kept**, whichever marketplace it
  came from. Claude Code drops it together with the plugin, so the app notes it in
  `code-agent-id` in its data folder before it removes one, and gives it to the plugin it
  installs next, also when you disconnected in between. When another CPersona plugin is on
  as you connect, Claude Code's settings count and not that note: with no `agent_id` in
  them, the new plugin gets none. The app does not know of a plugin you used in between and
  removed or turned off again, and then uses the noted `agent_id` all the same.

### A CPersona on a server

An entry that reaches a server over a network, by a URL or through CPersona's relay
(`CPERSONA_REMOTE_URL`), counts as a CPersona of another install when its name, or the host
or the path of its address, has `cpersona` in it. The app does not connect an AI app beside
such an entry, and neither switches nor removes it. An entry that starts another program on
this computer does not count, whatever it is named.

A connector of a claude.ai account is not in the settings of an AI app. Claude Code notes
the names of those it has seen in `~/.claude.json`, which is not documented. One with
`cpersona` in its name only keeps the setup from opening by itself, and has the memory
screens say that they cannot show the memories of such a CPersona if you use one: the app
does not know whether it is still there. Neither an address nor a connector's name is shown
or logged.

### Switching from another install

An AI app can already start a CPersona from `uvx`, `pipx`, `pip` or a source checkout. Its
row then offers to have that entry start the app's own CPersona. It first shows what will
change: the entry's name, the CPersona version before and after, the store, and the names of
the settings the entry keeps. Nothing is written until you agree, and restarting the AI app
makes it take effect. An AI app with several such entries is offered one after the other.

Only that AI app is switched. Others that use the same store go on starting the CPersona they
have, and the app names them before you agree: switch them too, because two versions of
CPersona may not read the store in the same way.

A switch replaces the command and the arguments of that one entry. Its name, its store, its
settings and every other byte of the file stay as they are. The other CPersona stays
installed and is not stopped: a service of it that runs is replaced by CPersona's own rule
when the AI app next starts it. The settings file itself is edited here, also for the AI apps
that have a command, because such a command writes a whole entry: it would have to be given
your API keys as arguments, which other programs can read, and would drop the rest of the
entry.

A switch is not offered, and the row of an AI app that is not connected says why, when

- the entry reaches a server over a network, is turned off (`enabled = false` or
  `"disabled": true`), or is held only by a folder's own settings;
- the entry does not tell the store, all of its settings or how CPersona is started: one
  that goes through `ssh`, `docker` or a script, names a path relative to a folder, gives a
  setting as a variable (`${MY_KEY}`), or takes settings from another file;
- another entry that gives the path of the same store does not tell its settings, or a
  settings file in the table above names a store and cannot be read: the clients of the store
  cannot be compared then;
- another client of the store gives CPersona other settings than the entry does, by the same
  signs as for connecting, as CPersona would refuse one of the two;
- a CPersona newer than the app's is known to open the store, as it may have changed the
  store in a way the older one does not read. When the entry does not name its version, the
  app asks that install's own Python once you press the button. `uvx` is asked without the
  network. When there is no answer, nothing is switched.

**The app cannot compare every client of the store, and says so before you agree.** It
compares the entries that give the store's whole path. It does not see a client that gives
the path with a `~` or a variable such as `$HOME`, or leaves it to a script. Nor does it see
one in a project's `.mcp.json` that cannot be read, or that is in a folder macOS guards, such
as Desktop or Documents: the app does not read those, so that macOS does not ask you for
access. The app knows of such a client only when CPersona's service ran for it. If you have
one, give it the same settings as the entry you switch, or CPersona can refuse one of the two.

Undoing a switch puts back the copy of the whole file, so it is offered only while nothing in
the file has changed since. Claude Code keeps more than settings in its file and changes it
often, so there the switch can usually not be undone this way; the copy stays for you to look
into. **Undoing brings back the CPersona you had, and an older one may misread a store that a
newer one has used.** It is not offered either once the app's plugin was added to that AI
app, whose hooks would stay behind, nor while Claude Code's settings of its plugins cannot be
read, as they may hold it. Disconnecting removes a switched entry like one the app added,
with its settings.

## The `cpersona` command in a terminal

The settings for CPersona look for the `cpersona` a terminal opened now would find, by asking
your shell for its `PATH`, say when that is not the app's, and offer to add the app's own. No administrator rights are needed,
and removing takes away only what the app added.

- On macOS and Linux the app makes a link to its launcher in `~/.local/bin`, `~/bin`,
  `/usr/local/bin` or `/opt/homebrew/bin`: the first that is on your `PATH` and that you
  can write to. When there is none, it shows the line to add to your shell's file. It never
  writes that file itself.
- On Windows it adds the launcher's folder to the end of your own `Path`.

Another `cpersona`, installed with `uv tool`, pipx or pip for instance, is never replaced.
When the app's own can be put before it on `PATH`, the settings say where the other one is
and that the app's then comes first, and ask before they add it. When it cannot, you have to
remove the other one first.

## In the menu bar

The app stays in the menu bar (the tray on Windows and Linux) when its window is closed.
Its icon is faint while no CPersona service runs, and crossed out too while the store it
stands for is kept stopped. A click on it opens a menu with the service's state in words
and lines to open the window and to quit, and, where the CPersona the app set up can do
it, one that stops the service or starts it again. On Linux the menu opens with a right
click, and a left click opens the window where the desktop hands the click to the app.
Launching the app again opens the window of the one that runs.

The settings can hide the icon and have the app start at login, which is off at first.
The app runs without its window only while the desktop shows its icon: started at login
it opens no window. On macOS it is also in the Dock while it runs, and macOS may bring it
to the front as it starts, at login too. With the icon hidden, or on a Linux desktop that
shows no tray icons, closing the window ends the app, and a start at login opens the
window. Whether the icon is hidden is kept in `settings.json` in the app's data folder;
starting at login is an entry of the system's own
(`~/Library/LaunchAgents/CPersona+.plist` on macOS, the registry's `Run` key on Windows,
`~/.config/autostart/CPersona+.desktop` on Linux). The entry starts the copy of the app
it was turned on in; when that copy is gone, as after a move, the next copy that is
started takes its place.

Neither closing the window nor quitting the app stops CPersona's service: AI apps keep
using memory without the app. The icon asks the service only whether it runs, which the
service does not count as use, so it still stops by itself when no one uses it.

## What communicates with the outside

The settings list what the app and the CPersona it sets up communicate with outside the
computer: the setup's downloads, the embedding model's once you agree to it, an embedding
server elsewhere when a store's settings name one, which is sent the text of records and
searches, and the links to the source and to the page to report a problem on, which open
in your browser. No usage data and no crash report is sent.

That list leaves out the following:

- CPersona 2.7.0b1, which the app installs now, asks PyPI for updates as it starts, at most
  once a day. The next version does not ask when the app set it up.
- The AI apps and their own commands, which the app runs to connect them, may communicate
  with their makers.

## Development

The app is a [Tauri 2](https://tauri.app/) shell around screens written in
React and TypeScript. To run it you need Node.js 24, a stable Rust toolchain and
[the system libraries Tauri needs on your platform](https://tauri.app/start/prerequisites/).

```sh
npm ci
npm run tauri dev
```

`npm run lint`, `npm test` and `npm run build` check the screens; `cargo fmt --check`,
`cargo clippy` and `cargo test` in `src-tauri/` check the Rust side. CI runs the
same commands.

### uv and installers

`cargo build`, `cargo test` and `tauri dev` need no uv. To build installers:

```sh
npm run bundle
```

This fetches uv for this computer into `src-tauri/binaries/` (not kept in git),
refusing it unless its SHA-256 matches the one pinned in
[`scripts/fetch-uv.mjs`](scripts/fetch-uv.mjs), and builds with
[`src-tauri/tauri.bundle.conf.json`](src-tauri/tauri.bundle.conf.json), which adds
uv and its license. A plain `tauri build` makes no installer, so none leaves
without uv. To try one real setup on this computer, in a temporary folder that is
removed afterwards (it downloads Python and every package):

```sh
node scripts/fetch-uv.mjs
cd src-tauri && cargo test --locked provision::runner::tests::live -- --ignored --nocapture
```

To move to another CPersona or Python version, change `pyproject.toml`, then lock
again with the bundled uv, without your own uv settings (another package index,
for one):

```sh
UV_NO_CONFIG=1 src-tauri/binaries/cpersona-plus-uv-<target> lock --project src-tauri/runtime
```

The tests check that every package the lock installs has a wheel for each
computer the app is built for. To move to another uv version, change
`UV_VERSION` and the four hashes in `scripts/fetch-uv.mjs` to the digests GitHub
lists for that release, copy its `LICENSE-MIT` to `src-tauri/licenses/uv/`, and
run the real setup above: the progress the app shows is read from uv's messages
and cache, and shows no amount when those change.

Intel Macs get CPersona without cryptography. That package publishes no Intel Mac wheels
after 48.0.1, whose published advisories
([GHSA-jwv3-5hgf-82ww](https://github.com/advisories/GHSA-jwv3-5hgf-82ww),
[GHSA-g6cj-pr64-35w5](https://github.com/advisories/GHSA-g6cj-pr64-35w5),
[GHSA-m2h6-j472-rp4c](https://github.com/advisories/GHSA-m2h6-j472-rp4c)) are fixed only
in 49.0.0 and 50.0.0. CPersona uses it only to check the sign-in tokens of a server that
others reach over a network with OAuth. On an Intel Mac the CPersona this app sets up
refuses every such token, so run a server like that from an install of its own.

The app decides which CPersona it runs, so its setup leaves a file named
`cpersona-managed-by` in the environment, with the app's name in it. A CPersona that knows
the file then asks PyPI for no updates and offers no `pip` command; changing the version by
hand would make the app report the setup as damaged and replace it. 2.7.0b1, which the app
installs now, does not know it yet and still does both. The entries the app adds do not
turn the check off instead: that is a setting of the store, which every client of one store
has to give alike, so an app connected to CPersona in another way would be refused.

Not decided yet:

- On Windows the launcher is a copy of uv's own `cpersona.exe` for the release,
  which cannot drop `PYTHONHOME` and `PYTHONPATH` as the macOS and Linux script
  does. When such a setting stops it, the setup's start check reports that
  instead of switching to it.

The screens read the store through CPersona's local service. To see data while
developing, have a CPersona 2.7 service running on this machine (an AI app
connected to CPersona starts one when it uses memory); the app reads from the
most recently started one.

The search shows results in the order CPersona's recall gives them to an AI, which the
service answers at `/api/v1/search?sort=relevance`. CPersona 2.7.0b1, the version the app
installs, does not have that order yet. With a service that lacks it the search button is
disabled, and it works once the running service has it.

## License

The app is licensed under the GNU Affero General Public License, version 3 only
(AGPL-3.0-only); see [LICENSE](LICENSE). If you change the app and let others use
your version over a network, you must offer them its source. CPersona itself is
MIT-licensed, and this app does not change that.

The installers include uv, which is offered under the MIT or the Apache 2.0
license; they carry its MIT license text
([src-tauri/licenses/uv](src-tauri/licenses/uv)).

## Contributing

Pull requests from outside the project are not accepted yet: contributors will
be asked to sign a contributor license agreement first, and that agreement is
not in place. Bug reports and suggestions are welcome as issues.
