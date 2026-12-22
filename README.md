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
A setup does not replace a newer CPersona, set up by a newer copy of the app,
unless it is asked to move CPersona back: the newer version may have changed
the store in a way the older one does not read.

On a computer with no CPersona the window opens on four steps: the store, the
embedding model, the AI apps to connect, and the setup itself, which shows each part
with the amounts the programs report and none where they report none. A part that
fails stops there with its reason until it is tried again, and a part this build or
the installed CPersona cannot do is marked so and skipped. A setup goes on with the
window closed. If the app is quit in the middle it goes on at the next start, but one
that had stopped waits for the user. The steps can be left at any time, and do not come
back by themselves after that; they are also only offered, by a button, where an AI app
already has an entry for CPersona or a service runs.

The store is not a choice yet: the step shows the one the app's connections use. It is
one the AI apps' settings name, the one whose service runs or else the last used of
them; with none, the store of the service that runs; else the last one CPersona noted,
if it was used with no settings besides its path; else a new file. Nor is a model set up
yet. CPersona gives records vectors only once the store's settings name an embedding
mode, all clients of a store have to share its settings, and the app gives a store only
its path. So a store the app connects is searched by keyword, whether it is new or was
there before, unless another install or a running service gives it other settings. The
step says so, and downloads nothing. Once the app's settings name a mode (`settings` in
[`src-tauri/src/provision/first_run.rs`](src-tauri/src/provision/first_run.rs)), the
step shows what CPersona would download and asks before it does.

The last part starts the store's service with `cpersona service start`, which prefers
the settings its last service had to the ones it is given, and CPersona refuses an AI
app whose settings differ from the running service's. So the setup starts one only when
it is sure to run with nothing but the path, as the apps the setup connects do.
Otherwise the start is left to the first AI app that uses the store, as it is with a
CPersona that has no such command.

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
  and replaces it. Whether the launcher turns the check off is left to the
  change that writes AI apps' settings: it is a setting of the store, which
  every client of one store has to share.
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
- `cpersona` is not put on `PATH`. Doing so would need an entry in the user's
  `PATH` on Windows and a link or a shell profile line on macOS and Linux, and a
  check for a `cpersona` installed with pip or uvx that comes first on `PATH`.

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
