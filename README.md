<div align="center">

# CPersona+

**Give your AI apps a long-term memory, and see what they remember.**

CPersona+ is a desktop app for [CPersona](https://github.com/Cloto-dev/cpersona), the long-term memory of AI agents.
It sets CPersona up, connects it to the AI apps on your computer, and shows what they remember, all without a command line.

[![CI](https://github.com/Cloto-dev/cpersona-plus/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Cloto-dev/cpersona-plus/actions/workflows/ci.yml) [![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0--only-blue.svg)](LICENSE) [![Platforms: macOS, Windows, Linux](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey.svg)](#status-and-languages)

[CPersona](https://github.com/Cloto-dev/cpersona) · [Setup](docs/setup.md) · [Connecting AI apps](docs/connecting.md) · [Using the app](docs/using.md) · [Privacy](docs/privacy.md) · [Contributing](CONTRIBUTING.md)

<img src="docs/images/graph.png" alt="The graph view: 72 memories as points grouped around three agents, with lines joining memories of similar content" width="860">

<sub>The graph view, showing a sample store of 72 fictional memories.</sub>

</div>

**The app is in early development.** There is no release yet.

## Why CPersona+

CPersona is a server that AI apps talk to over MCP, the Model Context Protocol, which many of them
share for reaching tools. By itself it is set up with commands and settings files. This app does that
part for you.

- **No Python to install.** The app installs CPersona and a Python of its own into its own folder, and
  leaves any Python you have alone.
- **Your AI apps, connected with a button.** Claude Code, Codex, Antigravity, Grok Build, Claude Desktop
  and Cursor, on macOS, Windows and Linux. The app copies an AI app's settings before it changes them.
- **See what is remembered.** Browse the memories of every agent, its episodes (summaries of past
  sessions) and its profile (what it knows of you and your projects in general), and a graph of how the
  memories relate.
- **Works with the memories you have.** If CPersona is there already, the app offers its store, the
  file that holds your memories, first. It can also switch an AI app from another install to its own
  CPersona, and names what changes before it does.
- **Your memories are a file on your computer.** The app sends no usage data and no crash reports, and
  [Privacy and files](docs/privacy.md) lists what does communicate with the outside.
- **Memory works without the app.** Your AI apps go on using CPersona when you close or quit the app.

## Quick start

There is no download yet; one comes with the first beta. Until then you can build the app. You need
Node.js 24, a stable Rust toolchain and
[the system libraries Tauri needs](https://tauri.app/start/prerequisites/).

```sh
git clone https://github.com/Cloto-dev/cpersona-plus.git
cd cpersona-plus
npm ci
npm run bundle
```

This leaves an installer for your system under `src-tauri/target/release/bundle/`. To work on the app
itself, run `npm run tauri dev` instead. That build cannot install CPersona, as
[Development](docs/development.md) explains.

On a computer with no CPersona, the app opens on its setup:

1. **Store.** See where your memories will be kept, or choose between a store you have and a new one.
2. **Embedding model.** See what the model for searching by meaning is. It is a separate download, and
   the last step asks before it starts that.
3. **AI apps.** Choose the ones to connect.
4. **Installation.** The app installs CPersona and connects the AI apps. Restart them afterwards.

## A look inside

The pictures show sample data.

![The memory list after a search: eight memories, best match first and framed in blue, each with its agent, time and number of recalls](docs/images/memories.png)

**Memories.** A search gives the memories an AI app would get for the same question, best match first.
Press one to [read it in full](docs/using.md#reading-a-memory-or-an-episode). You can also
[write one yourself](docs/using.md#writing-a-memory), and [lock one](docs/using.md#locking-a-memory) against changes.

![The history screen: recalls and writes of three agents listed by day, with the question or the memory's text on each row](docs/images/history.png)

**History.** What your agents stored and changed, and what they asked if you turn that recording on.

![The process screen: the CPersona service and the CEmbedding server running, each with its version, memory use and a stop button, and the embedding model between them](docs/images/process.png)

**Processes.** What runs in the background and how much memory it takes, with buttons to stop and start it.

## How it works

```mermaid
flowchart LR
  AI["Your AI apps"] -->|MCP| S["CPersona service"]
  App["CPersona+"] -->|local HTTP API| S
  S --> DB[("Store: one file")]
  S -->|text to embeddings| E["CEmbedding"]
```

- **CPersona holds the data.** Each store is one database file, and a CPersona service on your computer
  serves it to the AI apps and to this app. CPersona also works without this app, installed with `pip`
  or `uvx`.
- **CPersona+ never opens the store itself.** It asks the service through its versioned HTTP API
  (`/api/v1`) and runs `cpersona` commands. It shows memories but keeps no copy of them.
- **[CEmbedding](https://github.com/Cloto-dev/CEmbedding) makes the embeddings**, the vectors a search by
  meaning needs. The app installs it with CPersona, and it runs once you agreed to download its model.
  Without the model, memories are searched by keyword.
- **The two have versions of their own.** Each version of the app installs one exact version of
  CPersona, the one it was tested with, and each release will name that version.

## Documentation

| Page | What it covers |
| --- | --- |
| [Setting CPersona up](docs/setup.md) | The four steps, choosing a store, the embedding model, updates, the `cpersona` command |
| [Connecting AI apps](docs/connecting.md) | What connecting changes, the plugin, a CPersona on a server, switching from another install |
| [Using CPersona+](docs/using.md) | Stopping and starting, the state of the store, tools, recorded recalls, the menu bar |
| [Privacy and files](docs/privacy.md) | What communicates with the outside, where files are kept, what deletes them |
| [When something does not work](docs/troubleshooting.md) | What the app's messages mean and what helps |
| [Development](docs/development.md) | Running from source, checks, building installers, moving to another version |
| [Releasing](docs/releasing.md) | For the maintainer: the release, the feed of updates, trying an update, going back |

## Status and languages

The app is in English and Japanese. It begins in your system's language, and you can
[choose another](docs/using.md#the-language). The pages here are in English.

The app is made for these systems:

| System | Automatic checks |
| --- | --- |
| macOS 14 or later, Apple silicon | None |
| macOS 14 or later, Intel | A real setup and real connections, when either changes |
| Windows, x64 | A real setup and real connections, when either changes |
| Linux, x64 | Every change; a real setup and real connections, when either changes |

The checks run on hosted machines and do not open the app's window, so they say nothing about how the
screens look and behave on Windows and Linux.

## Contributing

Bug reports and suggestions are welcome as issues, and so is a sentence that confused you. Pull requests
are not accepted yet: [CONTRIBUTING.md](CONTRIBUTING.md) says why and what helps now.

## Support

[SUPPORT.md](SUPPORT.md) says which question goes where. Report a vulnerability privately, as
[SECURITY.md](SECURITY.md) describes.

## License

The app is licensed under the GNU Affero General Public License, version 3 only (AGPL-3.0-only); see
[LICENSE](LICENSE). If you change it and let others use your version over a network, you must offer them
its source. CPersona itself is MIT-licensed, and this app does not change that. The installers include
[uv](https://github.com/astral-sh/uv), offered under the MIT or the Apache 2.0 license, with its
[MIT license text](src-tauri/licenses/uv/LICENSE-MIT). Beside it, `third-party.txt` lists the Rust
crates and the npm packages in the app with their licenses, and says where to find those of the rest.
