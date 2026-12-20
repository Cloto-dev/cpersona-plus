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

## License

The app is licensed under the GNU Affero General Public License, version 3 only
(AGPL-3.0-only); see [LICENSE](LICENSE). If you change the app and let others use
your version over a network, you must offer them its source. CPersona itself is
MIT-licensed, and this app does not change that.

## Contributing

Pull requests from outside the project are not accepted yet: contributors will
be asked to sign a contributor license agreement first, and that agreement is
not in place. Bug reports and suggestions are welcome as issues.
