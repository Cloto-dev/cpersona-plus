# Development

This page covers running the app from its source, the checks a change has to pass, building
installers, moving to another version of CPersona, Python or uv, and how the CPersona the app installs
differs from one you install yourself.

The app is a [Tauri 2](https://tauri.app/) shell, written in Rust, around screens written in React and
TypeScript. The screens are in `src/`, and the Rust side is in `src-tauri/`.

## Running the app

You need Node.js 24, a stable Rust toolchain and
[the system libraries Tauri needs on your platform](https://tauri.app/start/prerequisites/).

```sh
npm ci
npm run tauri dev
```

A build made this way carries no uv, the program that installs CPersona, so [the setup](setup.md)
cannot install CPersona in it. [Build an installer](#building-installers) for that.

### Data to look at

The screens read the store through CPersona's local service. To see data, have a CPersona 2.7 service
running on your computer: an AI app connected to CPersona starts one when it uses memory. The app reads
from the service of the store chosen in the setup. Where none was chosen, it takes the service that was
started last, and stays with it while it runs.

The search shows results in the order CPersona's recall gives them to an AI, which the service answers
at `/api/v1/search?sort=relevance`. With an older service, which lacks that order, the search button is
disabled.

The button that adds missing embeddings, **Add now** on the process screen, asks the service at
`POST /api/v1/repair`.

[Which store a new entry names](connecting.md#which-store-a-new-entry-names) is decided by
`store_to_name` in [`write.rs`](../src-tauri/src/connections/write.rs), whose comment gives the reasons
for the order.

## Checks

| Where | Commands |
| --- | --- |
| The screens, in the repository's folder | `npm run lint`, `npm test`, `npm run build` |
| The Rust side, in `src-tauri/` | `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings`, `cargo test --locked` |

CI runs the same commands on Linux. When a pull request changes the setup or the connections, CI also
does a real setup on Windows, Linux and an Intel Mac, and connects AI apps there with their own commands.

## Building installers

```sh
npm run bundle
```

An installer is made on the system it is for, and is left in Cargo's target folder under
`release/bundle/`, which is `src-tauri/target/release/bundle/` unless you moved it:

| System | What is made |
| --- | --- |
| macOS | `dmg/CPersona-plus_<version>_aarch64.dmg`, or `_x64.dmg` on an Intel Mac. In `macos/` the app, and the archive of it that [an update](#the-files-of-an-update) is |
| Windows | `nsis/CPersona-plus_<version>_x64-setup.exe`. It installs for one user, without an administrator |
| Linux | `appimage/CPersona-plus_<version>_amd64.AppImage` |

- **Linux**: build on Ubuntu 24.04. An AppImage needs a glibc at least as new as the one it was built
  with, and brings along the build system's WebKitGTK, so install that system's updates first.
- **macOS**: Finder opens for a moment to arrange the window of the disk image. With `CI=true` before
  the command it stays closed, and the window is left as it is.
- An Apple silicon Mac can build for Intel Macs, after `rustup target add x86_64-apple-darwin`:
  `npm run bundle -- --target x86_64-apple-darwin`. The files are in `x86_64-apple-darwin/release/bundle/`
  then.

The installers are not signed, and the app in them never looks for updates: only
[a release](releasing.md) is built with the settings for that.

[`scripts/bundle.mjs`](../scripts/bundle.mjs) takes these steps:

1. It fetches uv into `src-tauri/binaries/`, which is not kept in git, and refuses it unless its SHA-256
   matches the one pinned in [`scripts/fetch-uv.mjs`](../scripts/fetch-uv.mjs).
2. It writes two files into `src-tauri/licenses/`, which are not kept in git either. `third-party.txt`
   lists the Rust crates and npm packages in the app, with their licenses. It stops at one that has no
   license, or one that is not known to fit AGPL-3.0-only.
   [`scripts/third-party.mjs`](../scripts/third-party.mjs) has the list of those that are, and CI checks
   every change against it. `rust/COPYRIGHT-library.html` has the notices of Rust's standard library, and
   is copied from the compiler, as rustup installs it.
3. On Linux it fetches the tools that make an AppImage, which Tauri would download without a check, and
   refuses any whose SHA-256 is not the one pinned in
   [`scripts/fetch-appimage-tools.mjs`](../scripts/fetch-appimage-tools.mjs). After the build it checks
   that the AppImage was made with these.
4. It runs Tauri with [`src-tauri/tauri.bundle.conf.json`](../src-tauri/tauri.bundle.conf.json), which
   adds uv and the licenses to the installer. What differs between the systems is in
   `src-tauri/tauri.windows.conf.json`, `tauri.macos.conf.json` and `tauri.linux.conf.json`, which Tauri
   reads by itself. The AppImage gets the licenses of Ubuntu's libraries: the tools add those of most
   packages, and `tauri.linux.conf.json` names the others. A release stops where one is missing, and
   says of which package. A release is built with [`tauri.release.conf.json`](../src-tauri/tauri.release.conf.json)
   too, which has the address to ask for updates and the key to check them with.
5. On a Mac it packs the app into the archive that an app there is updated with. Tauri would do that only
   with the key that signs updates at hand.
6. It names the files, which Tauri would begin with `CPersona+`, without the plus sign.

A plain `tauri build` makes no installer, so that none is made without uv. `cargo build`, `cargo test`
and `tauri dev` need no uv.

### The files of an update

The app is updated with the setup program on Windows, the AppImage on Linux, and on a Mac an archive of
the app, `CPersona-plus_<version>_aarch64.app.tar.gz` or `_x64.app.tar.gz`. Each needs a signature that
names the version. [The release](releasing.md) does all of this by itself, and this is how to do it by hand:

```sh
npx tauri signer sign --app-version <version> <file>
```

With the files and their signatures (`.sig`) in one folder, this checks them as the app will. The key is
the public one of the app that people have.

```sh
node scripts/update-feed.mjs check <folder> --version <version> --key <public key>
```

And this makes the `latest.json` that tells the app of the version, after the same check. It stops when
the folder has nothing for a system that the `latest.json` before had. For the first one, `--first`
stands in place of `--previous`.

```sh
node scripts/update-feed.mjs make <folder> --version <version> --key <public key> \
  --url <https address the files are downloaded from> --previous <latest.json> --output <file>
```

The file also names the oldest systems the app runs on, which are in
[`scripts/update-feed.mjs`](../scripts/update-feed.mjs).

### Trying a real setup

This runs one real setup in a temporary folder that is removed afterwards. It downloads Python and
every package, and not the embedding model.

```sh
node scripts/fetch-uv.mjs
cd src-tauri && cargo test --locked provision::runner::tests::live -- --ignored --nocapture
```

## Moving to another version

### CPersona or Python

1. Change the version in [`src-tauri/runtime/pyproject.toml`](../src-tauri/runtime/pyproject.toml).
   CPersona is named with its `embedding` extra, without which it is installed with nothing to run the
   embedding model.
2. Lock again with the bundled uv, which `node scripts/fetch-uv.mjs` fetches. `UV_NO_CONFIG` keeps your
   own uv settings out, another package index for one. `<target>` is your computer's Rust target.

   ```sh
   UV_NO_CONFIG=1 src-tauri/binaries/cpersona-plus-uv-<target> lock --project src-tauri/runtime
   ```

3. Run the tests. They check that every package the lock installs has a wheel, a ready-built package,
   for each computer the app is built for, and that the oldest macOS named in
   [`src-tauri/tauri.conf.json`](../src-tauri/tauri.conf.json) is one they all install on. After a change
   of CPersona's version two tests fail until what they name is compared with the new version: the lists
   of CPersona's settings in `src-tauri/src/connections.rs`, and the types of the findings of its checks
   in `src/health/words.ts`.

### uv

1. In `scripts/fetch-uv.mjs`, change `UV_VERSION`, and the four hashes to the digests GitHub lists for
   that release.
2. Copy the release's `LICENSE-MIT` to `src-tauri/licenses/uv/`.
3. Run [the real setup](#trying-a-real-setup). The progress the app shows is read from uv's messages and
   cache, and shows no amount when those change.

### Tauri's command line

A test fails when another version of `@tauri-apps/cli` is installed, as parts of the installers are taken
from [the bundler in it](https://github.com/tauri-apps/tauri/tree/dev/crates/tauri-bundler/src/bundle).
Compare these files of the bundler with those of the version before, and change `TAURI_CLI` in
`scripts/fetch-appimage-tools.mjs` last:

- `linux/appimage/linuxdeploy.rs` has the names and addresses of the tools in
  `scripts/fetch-appimage-tools.mjs`, and what it leaves of them beside the AppImage.
- `linux/appimage/linuxdeploy-plugin-gtk.sh` sets the variables that
  [`xdg-open`](../src-tauri/installer/linux/xdg-open) keeps from a browser, and `outside_appimage` in
  `src-tauri/src/provision.rs` from every other program the app starts.
- `windows/nsis/languages/English.nsh` and `Japanese.nsh` are in `src-tauri/installer/windows/` too, with
  another text for the box of the uninstaller, `deleteAppData`. A changed one needs its new SHA-256 in
  `scripts/bundle.test.mjs`.
- `windows/nsis/includes/pages/uninstall-confirm.nsh` has the size of that box, which has room for two
  lines.

## How the installed CPersona differs

### Updates are left to the app

The app decides which CPersona it runs, so its setup leaves a file named `cpersona-managed-by` in the
Python environment, with the app's name in it. A CPersona that knows the file does not ask PyPI for
updates and offers no `pip` command. If you change the version by hand, the app reports the setup as
damaged, and running the setup replaces it.

The entries the app adds to AI apps' settings do not turn the update check off instead. That is a
setting of the store, which every client of one store has to give alike, so an AI app connected to
CPersona in another way would be refused.

### Macs need macOS 14, and Intel Macs get an older ONNX Runtime

ONNX Runtime 1.23.2 is the last version with a wheel for Intel Macs, so they get that one, and all other
computers a current one. The project publishes no advisories, and none is known for 1.23.2, but the
release notes of later versions list security fixes. What it reads on an Intel Mac is limited: one model
that is checked by its SHA-256 as it is downloaded, and texts from programs on the same computer.

The current version has wheels for macOS 14 and later, and 1.23.2 for macOS 13 and later. The app names
macOS 14 as the oldest it opens on, one number for both kinds of Mac, so that nobody gets as far as a
setup that cannot install CPersona.

### Intel Macs get no cryptography package

The `cryptography` package publishes no Intel Mac wheels after 48.0.1, and that version has published
advisories that are fixed only in 49.0.0 and 50.0.0:
[GHSA-jwv3-5hgf-82ww](https://github.com/advisories/GHSA-jwv3-5hgf-82ww),
[GHSA-g6cj-pr64-35w5](https://github.com/advisories/GHSA-g6cj-pr64-35w5) and
[GHSA-m2h6-j472-rp4c](https://github.com/advisories/GHSA-m2h6-j472-rp4c). The app builds nothing from
source, so on an Intel Mac it installs CPersona without the package.

CPersona uses it only to check the sign-in tokens of a server that others reach over a network with
OAuth. On an Intel Mac the CPersona this app sets up refuses every such token, so run a server like that
from an install of its own.

### The Windows launcher keeps two Python settings

`PYTHONHOME` and `PYTHONPATH` in a user's environment can make the installed Python load files from
another one. On macOS and Linux the launcher, the file AI apps start CPersona with, is a script that
drops both. On Windows it is a copy of the `cpersona.exe` that uv makes, which cannot drop them.

When such a setting stops CPersona from starting, the setup's start check reports that, and the setup
does not switch to the new version. How to have the Windows launcher drop them is not decided yet.

## Contributing

Pull requests from outside the project are not accepted yet. [CONTRIBUTING.md](../CONTRIBUTING.md) says
why and what helps now, and [the README](../README.md#license) has the licenses of the app, CPersona and
uv.
