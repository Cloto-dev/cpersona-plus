# CPersona+

A desktop app for [CPersona](https://github.com/Cloto-dev/CPersona), local memory
for AI agents over MCP. It is for people who use AI apps but not a command line:
the app sets CPersona up, connects it to the AI apps on the computer, and shows
what it remembers.

**Status: early development.** Nothing here runs yet, and there is no release.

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
A setup does not replace a newer CPersona, set up by a newer copy of the app,
unless it is asked to move CPersona back: the newer version may have changed
the store in a way the older one does not read.

## How the app connects AI apps

Connecting an AI app adds one MCP server entry, `cpersona`, to that app's own settings.
The entry holds the launcher's absolute path and `CPERSONA_DB_PATH`, the store to open, and
nothing else. Every entry names a store, because without one CPersona opens a file in
whatever folder the AI app starts it in. Claude Code and Codex also get
[CPersona's plugin](#cpersonas-plugin).

The app chooses the store without asking. So that the AI apps share one memory, it takes
one that is in use or was used before, and names one of its own in `~/.cpersona` only when
it finds none to take. The comment on `store_to_name` in
[`write.rs`](src-tauri/src/connections/write.rs) gives the exact order. The process
screen lists the store once the app is connected. Look there when an AI app's settings
name a store whose file is gone, on a drive that is not connected for instance: the new
entry can name that same path.

| AI app | How its settings are changed | The settings file |
| --- | --- | --- |
| Claude Code | `claude mcp add` and `remove`, for the user | `~/.claude.json` |
| Codex | `codex mcp add` and `remove` | `~/.codex/config.toml`, or in `CODEX_HOME` |
| Antigravity | `agy mcp add` and `remove` | `~/.gemini/config/mcp_config.json` |
| Grok Build | `grok mcp add` and `remove`, for the user | `~/.grok/config.toml` |
| Claude Desktop | the file itself | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Cursor | the file itself | `~/.cursor/mcp.json` |

An AI app that has a command for this is changed only through it. The command is looked
for where it is usually installed and on the `PATH` of your login shell; when it is not
found, nothing is changed and the row says so. A file the app edits itself keeps every
other value as it is written and its permissions, and is replaced whole. The app gives up
when another program changed the file meanwhile, and never writes a file it cannot read as
JSON, comments in it included. After every change the settings are read again, and the
screen shows what they hold.

Disconnecting removes only entries that start this app's launcher, from the settings file
in the table. An app that already starts a CPersona installed another way is not connected
beside it: its row says so. Neither is one whose store is opened with settings the entry
does not carry (`EMBEDDING_MODE`, for one), as CPersona refuses the clients of a store
whose settings differ. The app knows of those from the settings files above, from
CPersona's running services and from what CPersona noted of the last one of each store; it
looks only at the settings' names. When only a program that is not in the table opened a
store with such settings and its service has ended, the store is left to that program: an
entry then names another one, and the memories in the two are not shared.

Before every change the settings file is copied to `settings-copies` in the app's data
folder, which only you can open. **A copy holds everything the file held, so it can hold
other servers' tokens.** `~/.claude/settings.json`, where Claude Code notes its plugins, is
copied too before the plugin is added or removed. The last ten of each file are kept. They
are for you to look into; the app never puts one back.

This works on macOS only so far. On Windows and Linux the rows show what was found and
connect nothing, until the settings' places there have been checked. Grok Build may also
load the servers in Claude Code's and Cursor's settings, so it can use CPersona through
them while its own row is not connected; the row says when that can be.

### CPersona's plugin

An agent with the memory tools alone does not know when to use them. CPersona's plugin for
Claude Code and Codex has hooks that remind it at the right moments, and skills that say
how. Connecting one of the two installs the plugin after the entry was added, and
disconnecting removes it before the entry goes. When it cannot be installed, the connection
stays, and the row says that the plugin is missing and offers to install it. When it cannot
be removed, the connection stays too, so that no hook sends the agent to tools it does not
have. That is so when `~/.claude/settings.json` is not valid JSON, for one: Claude Code
then removes no plugin, and the row names the file to correct.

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
  agent; the row says so before you press, and one the row did not show is not removed.
  One you turned off, or installed for a single project, is left alone.
- **An `agent_id` you gave the plugin in Claude Code is kept**, whichever marketplace it
  came from. Claude Code drops it together with the plugin, so the app notes it in
  `code-agent-id` in its data folder before it removes one, and gives it to the plugin it
  installs next, also when you disconnected in between. When another CPersona plugin is on
  as you connect, Claude Code's settings count and not that note: with no `agent_id` in
  them, the new plugin gets none. The app does not know of a plugin you used in between and
  removed or turned off again, and then uses the noted `agent_id` all the same.

## The `cpersona` command in a terminal

The general settings say which `cpersona` a terminal opened now would find, by asking your
shell for its `PATH`, and offer to add the app's own. No administrator rights are needed,
and removing takes away only what the app added.

- On macOS and Linux the app makes a link to its launcher in `~/.local/bin`, `~/bin`,
  `/usr/local/bin` or `/opt/homebrew/bin`: the first that is on your `PATH` and that you
  can write to. When there is none, it shows the line to add to your shell's file. It never
  writes that file itself.
- On Windows it adds the launcher's folder to the end of your own `Path`.

Another `cpersona`, installed with `uv tool`, pipx or pip for instance, is never replaced.
The settings show where it is. When the app's own can be put before it on `PATH`, they say
before you press that it then comes first; when it cannot, you have to remove the other one
first.

## In the menu bar

The app stays in the menu bar (the tray on Windows and Linux) when its window is
closed. Its icon is faint while no CPersona service runs. A click on it opens a menu with
the service's state in words and lines to open the window and to quit. On Linux the menu
opens with a right click, and a left click opens the window where the desktop hands the
click to the app. Where a Linux desktop shows no tray icons, closing the window ends the
app. Launching the app again opens the window of the one that runs.

Neither closing the window nor quitting the app stops CPersona's service: AI apps keep
using memory without the app. The icon asks the service only whether it runs, which the
service does not count as use, so it still stops by itself when no one uses it.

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

Not decided yet:

- CPersona checks PyPI for updates by default and suggests a `pip` or `uv pip`
  command for the environment it runs in. Running that inside the app's folder
  changes the installed version, and the app then reports the setup as damaged
  and replaces it. The entries the app adds do not turn the check off: that is a
  setting of the store, which every client of one store has to give alike, so an
  app connected to CPersona in another way would then be refused.
- Intel Macs: cryptography publishes no Intel Mac wheels after 48.0.1, which
  has published advisories fixed only in 49.0.0 and 50.0.0
  ([GHSA-jwv3-5hgf-82ww](https://github.com/advisories/GHSA-jwv3-5hgf-82ww),
  [GHSA-g6cj-pr64-35w5](https://github.com/advisories/GHSA-g6cj-pr64-35w5),
  [GHSA-m2h6-j472-rp4c](https://github.com/advisories/GHSA-m2h6-j472-rp4c)). The
  lock keeps 48.0.1 there so that a build for Intel Macs installs; whether the
  app supports Intel Macs is open.
- On Windows the launcher is a copy of uv's own `cpersona.exe` for the release,
  which cannot drop `PYTHONHOME` and `PYTHONPATH` as the macOS and Linux script
  does. When such a setting stops it, the setup's start check reports that
  instead of switching to it.

The screens read the store through CPersona's local service. To see data while
developing, have a CPersona 2.7 service running on this machine (an AI app
connected to CPersona starts one when it uses memory); the app reads from the
most recently started one.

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
