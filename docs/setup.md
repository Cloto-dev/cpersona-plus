# Setting CPersona up

This page covers how the app installs CPersona and updates it, how you choose where your memories are
kept, how the embedding model is downloaded, and how to use the `cpersona` command in a terminal.

## Words used in these pages

- A **store** is the database file that holds the memories.
- A **service** is the CPersona program that runs in the background for one store. The AI apps and
  this app reach the store through it.
- An **embedding** is the vector a search by meaning needs for a record. The **embedding server**
  makes them.

The app installs CPersona 2.7.0b2 now, and the pages describe the app with that one. With an older one,
[some parts are missing or disabled](troubleshooting.md#when-a-part-of-the-app-is-missing-or-disabled).

## The four steps

On a computer with no CPersona, the window opens on the setup.

| Step | What you do there |
| --- | --- |
| 1. 「記録先」 (Store) | See where memories will be kept, or [choose between two stores](#choosing-the-store) |
| 2. 「埋め込みモデル」 (Embedding model) | See what [the embedding model](#the-embedding-model) is for |
| 3. 「AIアプリとの接続」 (Connections to AI apps) | Choose the AI apps to connect |
| 4. 「インストール」 (Installation) | Watch each part being done, and agree to the model's download or go on without it |

You can leave the steps from the first one, with 「後でセットアップ」 (Set up later), and while the
installation runs or has stopped, with 「管理画面を開く」 (Open the app's screens). The button
「セットアップ」 (Setup) in the app's side bar opens them again. An installation that runs goes on behind the
app's screens, and shows again when the window is opened the next time. Steps you left while nothing
ran do not come back by themselves.

The window does not open on the steps, and only that button offers them, when CPersona may already be
in use:

- An AI app already has an entry for CPersona, one [on a server](connecting.md#a-cpersona-on-a-server)
  included, or its settings cannot be read.
- Claude Code has noted a claude.ai connector with `cpersona` in its name.
- A CPersona service runs, or is kept stopped.

**If your CPersona is on another computer**, press 「リモートのCPersonaに接続」 (Connect to a remote
CPersona) on the first step. It leaves the steps and opens the screen that [registers the
server](connecting.md#registering-a-server). You can look at its memories without the rest of the
setup. To connect the AI apps of this computer to it, finish the setup first, as they reach the server
through the CPersona that is installed here.

### While the installation runs

Each part shows its progress with the amounts the programs report, and no amount where they report
none.

- **A part fails.** It stops there and shows the reason, until you press 「再試行」 (Try again).
- **A part cannot be done** by this build of the app or by the installed CPersona. It is marked so
  and skipped.
- **You close the window.** The setup goes on, as long as the app stays [in the menu
  bar](using.md#in-the-menu-bar).
- **You quit the app.** The setup goes on at the next start. One that had stopped at a failure waits
  for you instead.

The AI apps are connected in the same way as on the app's own screen for that, with [CPersona's
plugin](connecting.md#cpersonas-plugin) where one belongs to the AI app. When only the plugin cannot
be installed, the setup goes on and says so. [Connecting AI apps](connecting.md) has the details.

### When the service starts

The last part starts the store's service, unless the service might run with more settings than the
store's path. The first AI app that uses the store starts it then. The reason is that CPersona starts a
service with the settings the store's last one had, and refuses an AI app whose settings differ from
those of the running service. The AI apps that the setup connects give only the path.

A store you [keep stopped](using.md#stopping-and-starting) is not started either, as starting it would
end that.

## Choosing the store

Where no store is found, there is nothing to choose: the first step shows the path of the new one,
which then counts as your choice. Where there is one, you choose between 「既存の記録先を使用」 (Use the
existing store), which is selected at first, and 「新規作成」 (Create a new one).

**The existing store** is the first of these that applies:

1. One that the AI apps' settings name: the one whose service runs, or else the last used of them.
2. The store whose service runs. If no AI app's settings name it, and CPersona noted another store as
   used after it with no settings besides its path, that other one is taken.
3. The last store that CPersona noted as used with no settings besides its path.
4. `~/.cpersona/memory.db`, if it is there and CPersona noted no other settings for it.

**A new store** is `~/.cpersona/memory.db`, or the next free name: `memory-2.db` and so on. It never
takes the path of a file that exists. The one exception to the name: when nothing is in use and an AI
app's settings name a store whose file is gone, the new store gets that path.

**AI apps on another store.** An AI app that is connected already is not moved, whether CPersona+
connected it or it starts another install. It goes on using the store its settings name, and does not
share memories with the one you choose. The step names these AI apps under your choice.

### What your choice decides

Your choice is saved in `settings.json` in [the app's data folder](privacy.md#the-apps-data-folder) when
you go on from the step. It comes before anything the app finds on the computer. The setup, the
service it starts and the AI apps you connect later all use it, also after a restart of the app.

The choice of an existing store counts only while its file is there. Once the file is moved or
deleted, the app looks on the computer again.

### Changing your choice

- **Before the installation runs, or after it failed**, go back to the first step. It offers the same
  two stores, also when an AI app has created the new one meanwhile.
- **After the setup is done**, open 「設定」 (Settings) → 「CPersona」 and press 「変更」 (Change) in the row
  「記録先」 (Store). The screen that connects the AI apps has a button for it too, 「記録先を変更」 (Change
  the store), where the settings of the store you chose keep an app from being connected. Leaving the
  steps before the installation goes back to the store you had.

## The embedding model

With an embedding model CPersona finds memories by their meaning, also when they use other words than
your question. The model is a download of about 0.6 GB. Without it, memories are searched by keyword.

Nothing is downloaded until you agree to it with the size and the host in view. You can do that

- at the second step, with 「ダウンロードして次へ」 (Download and continue);
- during the installation, when CPersona is only installed then, as it is CPersona that tells the
  size and the host; or
- later, under 「設定」 (Settings) → 「埋め込みモデル」 (Embedding model).

At the first two you can choose 「ダウンロードせずに続行」 (Continue without downloading) instead.

A download that stops, as it does when the app quits, continues from there the next time. The settings
show whether the files are in place, and 「再検証」 (Verify again) checks them whole.

Nothing has to be restarted afterwards. CPersona starts the embedding server by itself, and begins to
make the embeddings of the memories that were there before within about a minute.

On Windows the model also needs Microsoft's Visual C++ libraries. The setup installs them into the app's
own Python environment, from the package `msvc-runtime`, so nothing has to be installed beside the app.

The app runs CPersona's own command for all of this, `cpersona embedding`. The command knows the
files, where they come from and their hashes, and keeps them in one folder for you, whichever store
you use.

### When the setup offers the model

The app gives a store only its path. For such a store CPersona makes embeddings when the
`cembedding` package is installed beside it and you agreed to the model. The app installs that package
with CPersona, so the setup offers the model.

It does not offer the model for a store that is known to be given a setting of the search, such as an
embedding server, by an AI app's entry or by the service that runs for it. Such a store is searched as
those settings have it.

A store that another install's CPersona opens too is offered the model otherwise. One service searches
the store for all AI apps, and it uses the model when the app's CPersona started it, or another one that
has the `cembedding` package. For the service to use it whichever AI app comes first,
[switch the AI apps](connecting.md#switching-from-another-install) that start the other install to the
app's CPersona.

## Updating CPersona

When the installed CPersona is older than the one the app comes with, the side bar has a button
「アップデート」 (Update). The older one works until you press it.

The update replaces CPersona and restarts the service of your store, unless you keep the service
stopped or it is in the middle of a request. AI apps that are open keep running the older one until
you restart them. An update downloads no embedding model: 「設定」 (Settings) → 「埋め込みモデル」
(Embedding model) offers it.

A setup keeps a CPersona that is newer than the app's, which a newer copy of the app can have
installed: the newer version may have changed the store in a way the older one cannot read.

## Where the app puts CPersona

Everything the setup installs is in the app's own data folder.
[Privacy and files](privacy.md#the-apps-data-folder) says where that is on each system and what is in
it.

The app carries [uv](https://github.com/astral-sh/uv), a program that installs Python and Python
packages, and two files that say what to install:

- [`pyproject.toml`](../src-tauri/runtime/pyproject.toml) names the exact versions of CPersona and
  Python.
- [`uv.lock`](../src-tauri/runtime/uv.lock) pins every package with its hash.

uv downloads that Python and those packages into the data folder. Nothing is built from source, and
nothing is written to your own uv or Python folders.

AI apps start CPersona through a launcher in the data folder, `bin/cpersona` (`bin\cpersona.exe` on
Windows). Its path never changes, so AI apps' settings can point to it.

A setup can be run again after it stops at any point. It builds each version in a folder of its own
beside the one in use, checks that it starts, and switches the launcher last. The version before is
kept for AI apps that still run it.

## The `cpersona` command in a terminal

To use `cpersona` in a terminal, open 「設定」 (Settings) → 「CPersona」 and press 「追加」 (Add) in the row
「cpersonaコマンド」 (`cpersona` command). No administrator rights are needed.

- **On macOS and Linux** the app makes a link to its launcher in `~/.local/bin`, `~/bin`,
  `/usr/local/bin` or `/opt/homebrew/bin`: the first that is on your `PATH` and that you can write to.
  When there is none, it shows the line to add to your shell's file. It never writes that file itself.
- **On Windows** it adds the launcher's folder to the end of your own `Path`.

「削除」 (Remove) takes away only what the app added.

### When another `cpersona` is installed

The row says when a terminal opened now would run a `cpersona` that is not the app's, installed with
`uv tool`, pipx or pip for instance. The app finds out by asking your shell for its `PATH`, or on
Windows from the `Path` values in the registry.

The other command is never replaced or removed.

- Where the app's own can be put before it on `PATH`, the row says where the other one is and that the
  app's then comes first, and asks before it adds it.
- Where it cannot, as always on Windows, you have to remove the other one first.
