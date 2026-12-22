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

## In the menu bar

The app stays in the menu bar (the tray on Windows and Linux) when its window is
closed. Its icon is faint while no CPersona service runs. On macOS and Windows a click on
it shows the state in words, the number of memories while a service runs, and lines to
open the window and to quit. On Linux a right click shows a menu with the state and the
same two lines, without the number of memories, and a left click opens the window where
the desktop hands the click to the app. Where a Linux desktop shows no tray icons,
closing the window ends the app. Launching the app again opens the window of the one that
runs.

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

The screens read the store through CPersona's local service. To see data while
developing, have a CPersona 2.7 service running on this machine (an AI app
connected to CPersona starts one when it uses memory); the app reads from the
most recently started one.

## License

The app is licensed under the GNU Affero General Public License, version 3 only
(AGPL-3.0-only); see [LICENSE](LICENSE). If you change the app and let others use
your version over a network, you must offer them its source. CPersona itself is
MIT-licensed, and this app does not change that.

## Contributing

Pull requests from outside the project are not accepted yet: contributors will
be asked to sign a contributor license agreement first, and that agreement is
not in place. Bug reports and suggestions are welcome as issues.
