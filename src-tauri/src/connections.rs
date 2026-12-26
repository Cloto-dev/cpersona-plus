//! Which AI apps are on this computer, whether each one's MCP settings already
//! start CPersona, and which stores those settings have CPersona open. This file
//! only reads; [`write`] adds and removes CPersona+'s own entry. The settings files
//! hold other servers' environment values and tokens, and their paths hold the
//! user's name, so the answers carry nothing more than they need: a classification
//! per app for the connections screen, and for the process screen the store paths
//! CPersona's own entries name.

pub mod write;

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value as Json;

use crate::processes::same_file;
use crate::provision::terminal::leads_to_launcher;
use crate::service::Settings;

/// One AI app, as the connections screen needs to know it.
#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
pub struct AppStatus {
    /// The app, by the screen's id: code, codex, desktop, cursor, agy or grok.
    pub id: &'static str,
    /// The app, its command or its settings are on this computer.
    pub present: bool,
    /// An MCP entry starts CPersona+'s own launcher.
    pub ours: bool,
    /// An MCP entry starts CPersona some other way (uvx, pip, a source checkout),
    /// reaches one on a server, or is named cpersona.
    pub other: bool,
    /// A settings file exists but could not be read as JSON or TOML; it may be
    /// in the middle of being rewritten, so "no entry" is not known.
    pub unreadable: bool,
}

/// Where to look. Everything is passed in, so tests point every place at a
/// temporary folder and never read this computer's own files.
pub struct Places {
    pub home: PathBuf,
    /// Folders that hold application bundles (macOS); empty elsewhere.
    pub app_dirs: Vec<PathBuf>,
    /// Folders outside the home folder where package managers put commands.
    pub bin_dirs: Vec<PathBuf>,
    /// Codex's own folder when CODEX_HOME moves it from ~/.codex.
    pub codex_home: Option<PathBuf>,
    /// The launcher CPersona+'s MCP entries start. None while the app installs
    /// none, so no entry counts as ours.
    pub launcher: Option<PathBuf>,
    /// Folders whose contents macOS shows only after the user allows it in a
    /// system dialog. Project folders in them are not read, so opening the
    /// screen never asks for that permission.
    pub protected: Vec<PathBuf>,
}

impl Places {
    pub fn of_this_computer(home: PathBuf) -> Places {
        let app_dirs = if cfg!(target_os = "macos") {
            vec![PathBuf::from("/Applications"), home.join("Applications")]
        } else {
            Vec::new()
        };
        let bin_dirs = if cfg!(unix) {
            vec![
                PathBuf::from("/opt/homebrew/bin"),
                PathBuf::from("/usr/local/bin"),
            ]
        } else {
            Vec::new()
        };
        let codex_home = std::env::var_os("CODEX_HOME")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from);
        // Desktop, Documents, Downloads, iCloud Drive, other cloud drives,
        // other apps' data, and removable and network volumes.
        let protected = if cfg!(target_os = "macos") {
            [
                "Desktop",
                "Documents",
                "Downloads",
                "Library/Mobile Documents",
                "Library/CloudStorage",
                "Library/Containers",
                "Library/Group Containers",
            ]
            .iter()
            .map(|d| home.join(d))
            .chain([PathBuf::from("/Volumes")])
            .collect()
        } else {
            Vec::new()
        };
        Places {
            home,
            app_dirs,
            bin_dirs,
            codex_home,
            launcher: None,
            protected,
        }
    }

    pub fn codex_dir(&self) -> PathBuf {
        self.codex_home
            .clone()
            .unwrap_or_else(|| self.home.join(".codex"))
    }

    /// Where a command is put: the user's own bin folder, then the shared ones.
    fn commands(&self, name: &str) -> Vec<PathBuf> {
        std::iter::once(self.home.join(".local/bin"))
            .chain(self.bin_dirs.iter().cloned())
            .map(|dir| dir.join(name))
            .collect()
    }

    fn command(&self, name: &str) -> bool {
        self.commands(name).iter().any(|c| c.exists())
    }

    /// A path in an application bundle, in each folder that holds bundles.
    fn in_bundles(&self, path: &str) -> Vec<PathBuf> {
        self.app_dirs.iter().map(|d| d.join(path)).collect()
    }

    fn bundle(&self, name: &str) -> bool {
        self.in_bundles(name).iter().any(|b| b.exists())
    }

    /// A project folder, or a file, that can be read without a permission dialog:
    /// an absolute path with no `..`, outside every protected folder. Names
    /// are compared without case, as macOS's file system does.
    pub fn readable_project(&self, folder: &Path) -> bool {
        let lower = |p: &Path| -> Vec<String> {
            p.components()
                .map(|c| c.as_os_str().to_string_lossy().to_lowercase())
                .collect()
        };
        let folder_parts = lower(folder);
        folder.is_absolute()
            && !folder
                .components()
                .any(|c| c == std::path::Component::ParentDir)
            && !self
                .protected
                .iter()
                .any(|d| folder_parts.starts_with(&lower(d)))
    }
}

const DB_PATH: &str = "CPERSONA_DB_PATH";
/// The setting that names the server CPersona's relay reaches.
const REMOTE_URL: &str = "CPERSONA_REMOTE_URL";

/// The CPersona version the two lists below were read from. A test compares it with the
/// version the app installs, as the lists change from version to version.
#[cfg(test)]
const LISTS_READ_FROM: &str = "2.7.0b1";

/// The settings that describe one client's connection, in which the clients of a store
/// may differ: `CONNECTION_SETTINGS` of CPersona's `service.py`. Every other `CPERSONA_*`
/// and `EMBEDDING_*` setting is the store's, and CPersona refuses a client that gives
/// another one than the store's running service has.
const OF_A_CONNECTION: [&str; 14] = [
    "CPERSONA_TRANSPORT",
    "CPERSONA_REMOTE_URL",
    "CPERSONA_AUTH_TOKEN",
    "CPERSONA_PROXY_MAX_INFLIGHT",
    "CPERSONA_HTTP_HOST",
    "CPERSONA_HTTP_PORT",
    "CPERSONA_LOCAL_SERVICE",
    "CPERSONA_SERVICE_DIR",
    "CPERSONA_SERVICE_TOKEN",
    "CPERSONA_SERVICE_KEY",
    "CPERSONA_SERVICE_SETTINGS",
    "CPERSONA_SERVICE_SALT",
    "CPERSONA_SERVICE_OWN",
    "CPERSONA_TOOL_SURFACE",
];

/// The settings that say something when they are empty: `EMPTY_IS_A_VALUE` of the same
/// file. Any other one counts as not set then.
const EMPTY_IS_A_VALUE: [&str; 2] = ["EMBEDDING_API_URL", "EMBEDDING_MODEL"];

/// Whether an environment variable is a setting that every client of a store has to
/// give alike, other than the store's path.
fn configures_store(name: &str, value: &str) -> bool {
    (name.starts_with("CPERSONA_") || name.starts_with("EMBEDDING_"))
        && name != DB_PATH
        && !OF_A_CONNECTION.contains(&name)
        && (!value.is_empty() || EMPTY_IS_A_VALUE.contains(&name))
}

/// The settings whose value is a path: CPersona compares them as the absolute file they
/// name, with `~` expanded, unlike the store's own path.
fn names_a_path(name: &str) -> bool {
    let mut ends = ["_PATH", "_FILE", "_DIR"].iter();
    name != DB_PATH && ends.any(|end| name.ends_with(end))
}

/// One MCP server entry. The values of its environment variables can be tokens, and its
/// address can hold one, so it is neither printed nor sent anywhere: of an entry only its
/// name, its store's path and its settings' names leave this process.
#[derive(Clone, PartialEq)]
struct Entry {
    name: String,
    command: Option<String>,
    /// The address of a server.
    url: Option<String>,
    args: Vec<String>,
    /// Its environment variables whose value is text.
    env: Vec<(String, String)>,
    /// The names of what else it holds: its members other than those above (a time
    /// limit, for one), and its environment variables whose value is not text.
    more: Vec<String>,
    /// It says that the AI app is not to start it.
    off: bool,
}

impl Entry {
    fn var(&self, name: &str) -> Option<&str> {
        let mut env = self.env.iter();
        env.find(|(n, _)| n == name).map(|(_, v)| v.as_str())
    }

    /// The address of the server it reaches over a network: its own, or the one it gives
    /// CPersona's relay.
    fn server(&self) -> Option<&str> {
        let address = match self.command {
            None => self.url.as_deref(),
            Some(_) if starts_relay(self) => self.var(REMOTE_URL),
            Some(_) => None,
        };
        address.filter(|address| !address.is_empty())
    }

    /// The settings of the store besides its path it gives CPersona, with `home` for `~`,
    /// spelled as CPersona compares them.
    fn settings(&self, home: &Path) -> Settings {
        let env = self.env.iter();
        env.filter(|(name, value)| configures_store(name, value))
            .map(|(name, value)| {
                let whole = names_a_path(name).then(|| absolute(value, home)).flatten();
                (name.clone(), whole.unwrap_or_else(|| value.clone()))
            })
            .collect()
    }
}

/// The absolute path `value` names, with no `..` or doubled separator; None when it is
/// relative to a folder the settings do not tell.
fn absolute(value: &str, home: &Path) -> Option<String> {
    let path = match value.strip_prefix('~') {
        Some("") => home.to_path_buf(),
        Some(rest) => home.join(rest.strip_prefix('/')?),
        None => PathBuf::from(value),
    };
    let mut whole = PathBuf::new();
    for part in path.is_absolute().then(|| path.components())? {
        match part {
            std::path::Component::ParentDir => _ = whole.pop(),
            part => whole.push(part),
        }
    }
    Some(whole.to_string_lossy().into_owned())
}

/// A settings file as read.
enum Read {
    Absent,
    Unreadable,
    Entries(Vec<Entry>),
}

/// An AI app's own command, which edits its settings.
struct Cli {
    name: &'static str,
    /// Where it is put, in the order to look.
    known: Vec<PathBuf>,
}

/// An AI app as found: whether it is here, and each settings file its MCP
/// entries are read from, as read.
struct App {
    id: &'static str,
    present: bool,
    /// The user's own settings file, which holds for every folder.
    file: PathBuf,
    /// The app's command that edits `file`; None where it has none.
    cli: Option<Cli>,
    /// The settings file that says which plugins are installed; None for an app that
    /// CPersona has no plugin for.
    plugins: Option<PathBuf>,
    /// `file` first, when it is there; then the narrower scopes.
    reads: Vec<Read>,
    /// The app once used a connector of the user's claude.ai account whose name has cpersona
    /// in it. It may be gone since, so this is no sign that there is one.
    connector_seen: bool,
}

impl App {
    /// The entries of `file`; None when it cannot be read.
    fn own_entries(&self) -> Option<&[Entry]> {
        match self.reads.first() {
            Some(Read::Entries(entries)) => Some(entries),
            Some(Read::Absent) | None => Some(&[]),
            Some(Read::Unreadable) => None,
        }
    }

    /// The entries the app uses CPersona by that are not CPersona+'s. One that is turned off
    /// is not among them, though it is there ([`AppStatus::other`]).
    fn others(&self, launcher: Option<&Path>) -> impl Iterator<Item = &Entry> {
        let entries = self.reads.iter().flat_map(|read| match read {
            Read::Entries(entries) => entries.as_slice(),
            Read::Absent | Read::Unreadable => &[],
        });
        entries.filter(move |e| !e.off && classify(e, launcher) == Some(Kind::Other))
    }

    /// The connections screen's answer for this app.
    fn status(&self, launcher: Option<&Path>) -> AppStatus {
        let mut status = AppStatus {
            id: self.id,
            present: self.present,
            ours: false,
            other: false,
            unreadable: false,
        };
        for read in &self.reads {
            match read {
                Read::Absent => {}
                Read::Unreadable => status.unreadable = true,
                Read::Entries(entries) => {
                    for e in entries {
                        match classify(e, launcher) {
                            Some(Kind::Ours) => status.ours = true,
                            Some(Kind::Other) => status.other = true,
                            None => {}
                        }
                    }
                }
            }
        }
        status
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Kind {
    Ours,
    Other,
}

/// Whether an entry starts CPersona+'s launcher, CPersona installed some other
/// way, or something else.
fn classify(e: &Entry, launcher: Option<&Path>) -> Option<Kind> {
    if let (Some(command), Some(launcher)) = (&e.command, launcher)
        && starts_launcher(command, launcher)
    {
        return Some(Kind::Ours);
    }
    if is_cpersona(e) {
        return Some(Kind::Other);
    }
    None
}

/// Whether a command is CPersona+'s launcher, by its own path or by that of a link to it,
/// as the one the app makes for a terminal is. Links are followed only for a command that
/// can be such a one, as every server of every AI app is asked about. A name without a path
/// is none: which program it starts is for the AI app's own `PATH` to tell.
fn starts_launcher(command: &str, launcher: &Path) -> bool {
    let path = Path::new(command);
    path == launcher
        || path.is_absolute() && is_cpersona_command(command) && leads_to_launcher(path, launcher)
}

/// The forms CPersona's own instructions register it with: the name cpersona,
/// `uvx cpersona` (with or without a version), the `cpersona` command pip puts
/// on PATH, `python -m cpersona` from a source checkout, and the checkout's
/// root `server.py`. A server reached over a network has no such form: what the user called
/// it, or its address, tells. That holds for no program started here, as another product can
/// have cpersona in its name.
fn is_cpersona(e: &Entry) -> bool {
    if e.name.eq_ignore_ascii_case("cpersona") {
        return true;
    }
    if let Some(address) = e.server()
        && (has_cpersona(&e.name) || address_has_cpersona(address))
    {
        return true;
    }
    if let Some(command) = &e.command
        && is_cpersona_command(command)
    {
        return true;
    }
    // `uvx cpersona`, `uvx cpersona@2.7.0` and `python -m cpersona` all carry
    // the package's name as an argument of its own.
    e.args
        .iter()
        .any(|arg| package_name(arg).eq_ignore_ascii_case("cpersona") || is_checkout_server(arg))
}

fn has_cpersona(text: &str) -> bool {
    text.to_ascii_lowercase().contains("cpersona")
}

/// Whether the host or the path of an address has cpersona in it. The user and the query are
/// not looked at: they are given to the server and do not say what it is.
fn address_has_cpersona(address: &str) -> bool {
    let rest = address.split_once("://").map_or(address, |(_, rest)| rest);
    let rest = &rest[..rest.find(['?', '#']).unwrap_or(rest.len())];
    let (server, path) = rest.split_at(rest.find('/').unwrap_or(rest.len()));
    let host = server.rsplit('@').next().unwrap_or(server);
    has_cpersona(host) || has_cpersona(path)
}

/// Whether `names`, the claude.ai connectors Claude Code notes that it has seen, has one with
/// cpersona in its name. That note is not documented: in any other form it says nothing.
fn names_a_connector(names: Option<&Json>) -> bool {
    match names {
        Some(Json::Array(names)) => names.iter().filter_map(Json::as_str).any(has_cpersona),
        Some(Json::Object(names)) => names.keys().any(|name| has_cpersona(name)),
        _ => false,
    }
}

/// The last part of a command's path.
fn file_name(command: &str) -> &str {
    command.rsplit(['/', '\\']).next().unwrap_or(command)
}

/// The file name of a command, without a Windows extension.
fn is_cpersona_command(command: &str) -> bool {
    let name = file_name(command);
    let stem = name.strip_suffix(".exe").unwrap_or(name);
    stem.eq_ignore_ascii_case("cpersona")
}

/// The name in a package requirement such as `cpersona@2.7.0`,
/// `cpersona==2.7.0` or `cpersona[extra]`.
fn package_name(arg: &str) -> &str {
    let end = arg
        .find(['@', '=', '<', '>', '~', '!', '[', ' '])
        .unwrap_or(arg.len());
    &arg[..end]
}

/// `.../cpersona/server.py`, the source checkout's entry point.
fn is_checkout_server(arg: &str) -> bool {
    let parts: Vec<&str> = arg.split(['/', '\\']).collect();
    parts.len() >= 2
        && parts[parts.len() - 1] == "server.py"
        && parts[parts.len() - 2].eq_ignore_ascii_case("cpersona")
}

/// The commands CPersona is started with on this computer: its own command, the
/// package runners its instructions use, and Python. A command that reaches
/// another computer or a container (ssh, docker, wsl), or starts a shell or
/// another runner, does not tell which store is opened here.
fn runs_here(command: &str) -> bool {
    let name = file_name(command).to_lowercase();
    let stem = name.strip_suffix(".exe").unwrap_or(&name);
    matches!(stem, "cpersona" | "uvx" | "uv" | "pipx" | "py") || stem.starts_with("python")
}

/// CPersona's relay to a remote server: `python -m cpersona.proxy_stdio`, or a
/// source checkout's `proxy_stdio.py`.
fn starts_relay(e: &Entry) -> bool {
    e.args
        .iter()
        .any(|arg| arg == "cpersona.proxy_stdio" || file_name(arg) == "proxy_stdio.py")
}

/// The store an entry has CPersona open on this computer, when its settings tell
/// it: a CPersona entry started here, other than the relay to a remote server, whose
/// CPERSONA_DB_PATH is an absolute path. CPersona opens that variable as written:
/// it does not expand `~`, and a relative path (its default `data/cpersona.db`
/// among them) is relative to the folder the AI app starts it in, which the
/// settings do not tell. An empty value is not absolute either.
///
/// The relay opens no store here, whatever its CPERSONA_DB_PATH says. Its address
/// setting, CPERSONA_REMOTE_URL, is read by the relay alone: on an entry that starts
/// the `cpersona` command it changes nothing, and that entry opens its store here.
fn store_of<'e>(e: &'e Entry, launcher: Option<&Path>) -> Option<&'e str> {
    let kind = classify(e, launcher)?;
    let command = e.command.as_deref()?;
    if !(kind == Kind::Ours || runs_here(command)) || starts_relay(e) {
        return None;
    }
    e.var(DB_PATH).filter(|path| Path::new(path).is_absolute())
}

fn entries_of_json(servers: Option<&Json>) -> Vec<Entry> {
    let Some(Json::Object(servers)) = servers else {
        return Vec::new();
    };
    servers
        .iter()
        .map(|(name, v)| {
            let args = v.get("args").and_then(Json::as_array);
            let text = |v: &Json| v.as_str().map_or_else(|| v.to_string(), str::to_owned);
            let env = v.get("env").and_then(Json::as_object);
            let env = || env.into_iter().flatten();
            let members = v.as_object().into_iter().flatten().map(|(k, _)| k);
            let members = members.filter(|k| !["type", "command", "args", "env"].contains(&&***k));
            let command = v.get("command").and_then(Json::as_str).map(str::to_owned);
            // Not every AI app calls it alike.
            let url = v.get("url").or(v.get("serverUrl")).and_then(Json::as_str);
            Entry {
                name: name.clone(),
                url: url.map(str::to_owned),
                command,
                args: args.into_iter().flatten().map(text).collect(),
                env: env()
                    .filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_owned())))
                    .collect(),
                more: env()
                    .filter_map(|(k, v)| (!v.is_string()).then_some(k))
                    .chain(members)
                    .cloned()
                    .collect(),
                // Codex and Grok Build say it in one way, Antigravity in the other.
                off: v.get("enabled") == Some(&Json::Bool(false))
                    || v.get("disabled") == Some(&Json::Bool(true)),
            }
        })
        .collect()
}

/// A file's text; an empty file counts as an empty settings file.
fn text(path: &Path) -> Result<Option<String>, ()> {
    match fs::read_to_string(path) {
        Ok(t) => Ok(Some(t)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(()),
    }
}

fn read_json(path: &Path) -> Result<Option<Json>, ()> {
    match text(path)? {
        None => Ok(None),
        Some(t) if t.trim().is_empty() => Ok(Some(Json::Object(Default::default()))),
        Some(t) => serde_json::from_str(&t).map(Some).map_err(|_| ()),
    }
}

fn servers_of(json: Result<Option<Json>, ()>) -> Read {
    match json {
        Ok(None) => Read::Absent,
        Err(()) => Read::Unreadable,
        Ok(Some(v)) => Read::Entries(entries_of_json(v.get("mcpServers"))),
    }
}

/// The `mcpServers` of a JSON settings file (Claude Desktop, Cursor,
/// Antigravity).
fn json_servers(path: &Path) -> Read {
    servers_of(read_json(path))
}

/// A project's .mcp.json. One that cannot be read counts as absent, whether the system
/// refuses it or it is not JSON: the project belongs to the user, and says nothing about
/// Claude Code's own settings file, the only one this app writes.
fn project_servers(path: &Path) -> Read {
    servers_of(read_json(path).or(Ok(None)))
}

/// The `[mcp_servers.*]` tables of a TOML settings file (Codex, Grok Build).
fn toml_servers(path: &Path) -> Read {
    match text(path) {
        Ok(None) => Read::Absent,
        Err(()) => Read::Unreadable,
        Ok(Some(t)) => match entries_of_toml(&t) {
            Some(entries) => Read::Entries(entries),
            None => Read::Unreadable,
        },
    }
}

/// None when `text` is not TOML.
fn entries_of_toml(text: &str) -> Option<Vec<Entry>> {
    let table = text.parse::<toml::Table>().ok()?;
    let servers = table.get("mcp_servers").map(serde_json::to_value);
    Some(entries_of_json(servers.transpose().ok()?.as_ref()))
}

/// Claude Code keeps entries in three scopes: user (the top-level
/// `mcpServers` of ~/.claude.json), local (`projects.<folder>.mcpServers` in
/// the same file) and project (`<folder>/.mcp.json`). A local or project entry
/// takes precedence over the user entry in its folder, so all three are read,
/// except a project's .mcp.json in a protected folder: reading it would make
/// macOS ask the user for access. A project file that cannot be read is skipped too.
fn claude_code(p: &Places) -> App {
    let file = p.home.join(".claude.json");
    let mut known = p.commands("claude");
    known.push(p.home.join(".claude/local/claude"));
    let present = file.exists() || known.iter().any(|c| c.exists());
    let mut reads = Vec::new();
    let mut connector_seen = false;
    match read_json(&file) {
        Ok(None) => {}
        Err(()) => reads.push(Read::Unreadable),
        Ok(Some(v)) => {
            connector_seen = names_a_connector(v.get("claudeAiMcpEverConnected"));
            reads.push(Read::Entries(entries_of_json(v.get("mcpServers"))));
            if let Some(Json::Object(projects)) = v.get("projects") {
                for (folder, project) in projects {
                    reads.push(Read::Entries(entries_of_json(project.get("mcpServers"))));
                    let folder = Path::new(folder);
                    if p.readable_project(folder) {
                        reads.push(project_servers(&folder.join(".mcp.json")));
                    }
                }
            }
        }
    }
    App {
        id: "code",
        present,
        file,
        cli: Some(Cli {
            name: "claude",
            known,
        }),
        plugins: Some(p.home.join(".claude/settings.json")),
        reads,
        connector_seen,
    }
}

/// The ChatGPT app carries Codex's command: in a folder of its own in later
/// versions, and as one file in earlier ones.
fn codex(p: &Places) -> App {
    let dir = p.codex_dir();
    let mut known = p.commands("codex");
    known.extend(p.in_bundles("ChatGPT.app/Contents/Resources/codex-cli/bin/codex"));
    known.extend(p.in_bundles("ChatGPT.app/Contents/Resources/codex-cli"));
    let file = dir.join("config.toml");
    App {
        id: "codex",
        present: dir.exists() || known.iter().any(|c| c.exists()),
        reads: vec![toml_servers(&file)],
        plugins: Some(file.clone()),
        file,
        cli: Some(Cli {
            name: "codex",
            known,
        }),
        connector_seen: false,
    }
}

fn claude_desktop(p: &Places) -> App {
    let file = p
        .home
        .join("Library/Application Support/Claude/claude_desktop_config.json");
    App {
        id: "desktop",
        present: p.bundle("Claude.app") || file.exists(),
        reads: vec![json_servers(&file)],
        file,
        cli: None,
        plugins: None,
        connector_seen: false,
    }
}

/// The editor, its command line tool (`cursor-agent`, which reads the same
/// settings) or its settings folder. Neither of its commands adds an entry.
fn cursor(p: &Places) -> App {
    let dir = p.home.join(".cursor");
    let file = dir.join("mcp.json");
    let present =
        p.bundle("Cursor.app") || p.command("cursor") || p.command("cursor-agent") || dir.exists();
    App {
        id: "cursor",
        present,
        reads: vec![json_servers(&file)],
        file,
        cli: None,
        plugins: None,
        connector_seen: false,
    }
}

/// ~/.gemini is shared with other tools, so only Antigravity's own settings
/// file, command or bundle tell that it is here.
fn antigravity(p: &Places) -> App {
    let file = p.home.join(".gemini/config/mcp_config.json");
    App {
        id: "agy",
        present: p.bundle("Antigravity.app") || p.command("agy") || file.exists(),
        reads: vec![json_servers(&file)],
        file,
        cli: Some(Cli {
            name: "agy",
            known: p.commands("agy"),
        }),
        plugins: None,
        connector_seen: false,
    }
}

fn grok(p: &Places) -> App {
    let dir = p.home.join(".grok");
    let file = dir.join("config.toml");
    let mut known = vec![dir.join("bin/grok")];
    known.extend(p.commands("grok"));
    App {
        id: "grok",
        present: file.exists() || known.iter().any(|c| c.exists()),
        reads: vec![toml_servers(&file)],
        file,
        cli: Some(Cli {
            name: "grok",
            known,
        }),
        plugins: None,
        connector_seen: false,
    }
}

/// Every AI app the connections screen lists, in the screen's order.
fn apps(p: &Places) -> [App; 6] {
    [
        claude_code(p),
        codex(p),
        claude_desktop(p),
        cursor(p),
        antigravity(p),
        grok(p),
    ]
}

/// A store the AI apps' MCP settings have CPersona open.
#[derive(Clone, Debug, PartialEq)]
pub struct Named {
    /// As the settings write it.
    pub path: String,
    /// Every entry that names it so starts a CPersona from before it had a local service, as
    /// the entry says: none of those has the store's service started.
    pub old: bool,
}

/// The stores the AI apps' MCP settings have CPersona open on this computer, each
/// path once as written, in the order found: the apps in the screen's order,
/// Claude Code's user scope before each folder's local and project scopes, and
/// within a file the entries and Claude Code's folders in their names' order, not
/// the file's, as a settings file is read without its order. An entry that is turned off has
/// nothing opened. Only these paths leave here, and whether their CPersona is too old for a
/// service. A settings file that is absent or cannot be read names no store.
pub fn named_stores(p: &Places) -> Vec<Named> {
    let launcher = p.launcher.as_deref();
    let mut stores: Vec<Named> = Vec::new();
    for app in apps(p) {
        for read in &app.reads {
            let Read::Entries(entries) = read else {
                continue;
            };
            for e in entries.iter().filter(|e| !e.off) {
                let Some(path) = store_of(e, launcher) else {
                    continue;
                };
                let old = write::starts_no_service(e);
                match stores.iter_mut().find(|s| s.path == path) {
                    Some(store) => store.old &= old,
                    None => stores.push(Named {
                        path: path.to_owned(),
                        old,
                    }),
                }
            }
        }
    }
    stores
}

/// The paths of [`named_stores`].
pub fn configured_stores(p: &Places) -> Vec<String> {
    named_stores(p)
        .into_iter()
        .map(|store| store.path)
        .collect()
}

/// The AI apps, by their ids, whose settings have CPersona open a store, whichever CPersona
/// that is, but not the one at `path`. One whose settings do not tell its store is not among
/// them.
pub fn apps_apart(p: &Places, path: &str) -> Vec<&'static str> {
    let launcher = p.launcher.as_deref();
    let apart = |app: &&App| {
        let entries = app.reads.iter().filter_map(|read| match read {
            Read::Entries(entries) => Some(entries),
            Read::Absent | Read::Unreadable => None,
        });
        let on = entries.flatten().filter(|e| !e.off);
        let mut stores = on.filter_map(|e| store_of(e, launcher)).peekable();
        stores.peek().is_some() && !stores.any(|s| same_file(s, path))
    };
    apps(p).iter().filter(apart).map(|app| app.id).collect()
}

/// Whether an AI app has settings of its own for `store`: an entry of another CPersona
/// install opens it, or may, as its settings do not always tell which store it opens
/// here. So may one in a settings file that cannot be read. An entry with no command (a
/// remote server) and the relay to one open no store here.
pub fn others_open(p: &Places, store: &str) -> bool {
    let launcher = p.launcher.as_deref();
    let opens = |e: &Entry| {
        classify(e, launcher) == Some(Kind::Other)
            && e.command.is_some()
            && !starts_relay(e)
            && store_of(e, launcher).is_none_or(|s| same_file(s, store))
    };
    apps(p)
        .iter()
        .flat_map(|app| &app.reads)
        .any(|read| match read {
            Read::Absent => false,
            Read::Unreadable => true,
            Read::Entries(entries) => entries.iter().any(opens),
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Every AI app the screen lists, in the screen's order.
    fn status(p: &Places) -> Vec<AppStatus> {
        let launcher = p.launcher.as_deref();
        apps(p).iter().map(|app| app.status(launcher)).collect()
    }

    /// A temporary home with no app in it, and no place outside it.
    struct Home {
        root: PathBuf,
    }

    impl Home {
        fn new(name: &str) -> Home {
            let root =
                std::env::temp_dir().join(format!("cpp-connections-{}-{name}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(root.join("home")).unwrap();
            Home { root }
        }

        fn places(&self) -> Places {
            Places {
                home: self.root.join("home"),
                app_dirs: vec![self.root.join("Applications")],
                bin_dirs: vec![self.root.join("bin")],
                codex_home: None,
                launcher: None,
                protected: Vec::new(),
            }
        }

        fn write(&self, rel: &str, body: &str) -> PathBuf {
            let path = self.root.join(rel);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, body).unwrap();
            path
        }

        fn status(&self, places: &Places, id: &str) -> AppStatus {
            status(places).into_iter().find(|s| s.id == id).unwrap()
        }
    }

    impl Drop for Home {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    const NOTHING: AppStatus = AppStatus {
        id: "",
        present: false,
        ours: false,
        other: false,
        unreadable: false,
    };

    fn is(id: &'static str, present: bool, ours: bool, other: bool) -> AppStatus {
        AppStatus {
            id,
            present,
            ours,
            other,
            ..NOTHING
        }
    }

    #[test]
    fn an_empty_home_has_every_app_missing_in_the_screens_order() {
        let h = Home::new("empty");
        let ids: Vec<&str> = status(&h.places()).iter().map(|s| s.id).collect();
        assert_eq!(ids, ["code", "codex", "desktop", "cursor", "agy", "grok"]);
        assert!(status(&h.places()).iter().all(|s| *s
            == AppStatus {
                id: s.id,
                ..NOTHING
            }));
    }

    #[test]
    fn each_app_is_found_by_its_own_signal() {
        let cases: [(&str, &str); 11] = [
            ("code", "home/.claude.json"),
            ("code", "home/.local/bin/claude"),
            ("codex", "home/.codex/config.toml"),
            (
                "codex",
                "Applications/ChatGPT.app/Contents/Resources/codex-cli",
            ),
            ("codex", "bin/codex"),
            ("desktop", "Applications/Claude.app/Contents/Info.plist"),
            ("cursor", "home/.local/bin/cursor-agent"),
            ("cursor", "Applications/Cursor.app/Contents/Info.plist"),
            ("agy", "home/.local/bin/agy"),
            ("agy", "home/.gemini/config/mcp_config.json"),
            ("grok", "home/.grok/bin/grok"),
        ];
        for (id, file) in cases {
            let h = Home::new(&format!("signal-{id}"));
            h.write(file, "");
            for s in status(&h.places()) {
                assert_eq!(s.present, s.id == id, "{file} made {} present", s.id);
                assert!(!s.unreadable, "{file}: {s:?}");
            }
        }
    }

    #[test]
    fn a_gemini_folder_alone_is_not_antigravity_and_a_claude_folder_alone_is_not_claude_code() {
        let h = Home::new("shared-folders");
        h.write("home/.gemini/settings.json", "{}");
        h.write("home/.claude/cpersona.db", "");
        assert!(status(&h.places()).iter().all(|s| !s.present));
    }

    #[test]
    fn an_installed_app_without_settings_is_present_with_no_entry() {
        let h = Home::new("no-settings");
        h.write("Applications/Claude.app/Contents/Info.plist", "");
        assert_eq!(
            h.status(&h.places(), "desktop"),
            is("desktop", true, false, false)
        );
    }

    #[test]
    fn entries_for_other_servers_and_unrelated_keys_are_not_cpersona() {
        let h = Home::new("unrelated");
        h.write(
            "home/Library/Application Support/Claude/claude_desktop_config.json",
            r#"{"preferences":{"x":true},"mcpServers":{"files":{"command":"npx","args":["-y","@example/files","/tmp/persona"]}}}"#,
        );
        h.write(
            "home/.codex/config.toml",
            "model = \"m\"\n[mcp_servers.docs]\ncommand = \"docs-server\"\nargs = [\"--port\", \"1\"]\n[mcp_servers.docs.env]\nTOKEN = \"t\"\n",
        );
        h.write(
            "home/.cursor/mcp.json",
            r#"{"mcpServers":{"cpersona-plus-notes":{"command":"uvx","args":["cpersona-plus-notes"]}}}"#,
        );
        let s = status(&h.places());
        assert_eq!(s[1], is("codex", true, false, false));
        assert_eq!(s[2], is("desktop", true, false, false));
        assert_eq!(s[3], is("cursor", true, false, false));
    }

    #[test]
    fn every_documented_install_form_counts_as_another_install() {
        let forms = [
            r#""cpersona":{"command":"uvx","args":["cpersona"]}"#,
            r#""memory":{"command":"uvx","args":["cpersona@2.7.0"]}"#,
            r#""memory":{"command":"uvx","args":["--from","cpersona==2.6.1","cpersona"]}"#,
            r#""memory":{"command":"/home/u/.local/bin/cpersona"}"#,
            r#""memory":{"command":"C:\\Python\\Scripts\\cpersona.exe"}"#,
            r#""memory":{"command":"/src/.venv/bin/python","args":["-m","cpersona"]}"#,
            r#""memory":{"command":"python3","args":["/src/CPersona/server.py"]}"#,
            r#""CPersona":{"type":"http","url":"https://memory.example/mcp"}"#,
        ];
        for form in forms {
            let h = Home::new("forms");
            h.write(
                "home/.cursor/mcp.json",
                &format!(r#"{{"mcpServers":{{{form}}}}}"#),
            );
            assert_eq!(
                h.status(&h.places(), "cursor"),
                is("cursor", true, false, true),
                "{form}"
            );
        }
    }

    #[test]
    fn near_misses_are_not_another_install() {
        let forms = [
            r#""m":{"command":"python","args":["-m","cpersonal"]}"#,
            r#""m":{"command":"python","args":["/src/other/server.py"]}"#,
            r#""m":{"command":"/opt/cpersona-tools/run"}"#,
            r#""m":{"command":"node","args":["-m","x","cpersona-plus"]}"#,
        ];
        for form in forms {
            let h = Home::new("near");
            h.write(
                "home/.cursor/mcp.json",
                &format!(r#"{{"mcpServers":{{{form}}}}}"#),
            );
            assert_eq!(
                h.status(&h.places(), "cursor"),
                is("cursor", true, false, false),
                "{form}"
            );
        }
    }

    #[test]
    fn a_server_is_cpersona_by_its_name_or_its_address_and_a_program_here_is_not() {
        let relay = |url: &str| {
            let env = serde_json::json!({ "CPERSONA_REMOTE_URL": url });
            serde_json::json!({"command": "python3", "args": ["proxy_stdio.py"], "env": env})
        };
        let at = |url: &str| serde_json::json!({ "url": url });
        let plain = "https://memory.example/mcp";
        let cases = [
            ("my-CPersona", at(plain), true),
            ("memory", at("https://CPersona.example/mcp"), true),
            ("memory", at("https://u:p@cpersona.example:8443"), true),
            ("memory", at("https://memory.example/t/cpersona/mcp"), true),
            (
                "memory",
                serde_json::json!({"serverUrl": "http://cpersona.example/mcp"}),
                true,
            ),
            ("cpersona-relay", relay(plain), true),
            ("memory", relay("https://cpersona.example/mcp"), true),
            ("memory", at(plain), false),
            ("memory", relay(plain), false),
            // The user and the query do not say what the server is.
            ("memory", at("https://cpersona:p@memory.example/mcp"), false),
            (
                "memory",
                at("https://memory.example/mcp?for=cpersona"),
                false,
            ),
            ("memory", at("https://memory.example#/cpersona"), false),
            // No server is reached.
            ("my-cpersona", relay(""), false),
            ("my-cpersona", at(""), false),
            ("my-cpersona", serde_json::json!({}), false),
            // Another product's program, whatever else its entry holds.
            (
                "cpersona-notes",
                serde_json::json!({"command": "uvx", "args": ["notes"]}),
                false,
            ),
            (
                "cpersona-notes",
                serde_json::json!({"command": "notes", "url": "https://cpersona.example/mcp"}),
                false,
            ),
            (
                "memory",
                serde_json::json!({"command": "notes", "env": {
                    "CPERSONA_REMOTE_URL": "https://cpersona.example/mcp"
                }}),
                false,
            ),
        ];
        for (name, entry, wanted) in cases {
            let h = Home::new("server");
            h.write(
                "home/.cursor/mcp.json",
                &mcp(serde_json::json!({ name: entry })),
            );
            let servers = serde_json::json!({ "mcp_servers": { name: entry } });
            h.write(
                "home/.codex/config.toml",
                &toml::to_string(&servers).unwrap(),
            );
            for id in ["cursor", "codex"] {
                let status = h.status(&h.places(), id);
                assert_eq!(status, is(id, true, false, wanted), "{name}: {entry}");
            }
        }
    }

    #[test]
    fn a_claude_ai_connector_is_only_a_hint_and_its_note_may_have_any_form() {
        let home = |note: &str| {
            let h = Home::new("connectors");
            let text = format!(r#"{{"mcpServers":{{}}{note}}}"#);
            h.write("home/.claude.json", &text);
            h
        };
        for (note, seen) in [
            (
                r#","claudeAiMcpEverConnected":["claude.ai Docs","claude.ai My CPersona"]"#,
                true,
            ),
            (
                r#","claudeAiMcpEverConnected":{"claude.ai cpersona":true}"#,
                true,
            ),
            (r#","claudeAiMcpEverConnected":["claude.ai Docs"]"#, false),
            (
                r#","claudeAiMcpEverConnected":[1,null,["cpersona"]]"#,
                false,
            ),
            (r#","claudeAiMcpEverConnected":"cpersona""#, false),
            (r#","claudeAiMcpEverConnected":null"#, false),
            (r#","somethingElse":["cpersona"]"#, false),
            ("", false),
        ] {
            let h = home(note);
            assert_eq!(claude_code(&h.places()).connector_seen, seen, "{note}");
            // It is no entry, and does not keep the file from being read.
            assert_eq!(
                h.status(&h.places(), "code"),
                is("code", true, false, false),
                "{note}"
            );
        }
    }

    #[test]
    fn an_entry_that_starts_the_launcher_is_ours() {
        let h = Home::new("ours");
        let launcher = h.root.join("home/Library/Application Support/app/cpersona");
        h.write(
            "home/.codex/config.toml",
            &format!(
                "[mcp_servers.cpersona]\ncommand = {:?}\nargs = []\n",
                launcher.to_str().unwrap()
            ),
        );
        let mut places = h.places();
        // Without a launcher, the same entry is another install (its name is cpersona).
        assert_eq!(h.status(&places, "codex"), is("codex", true, false, true));
        places.launcher = Some(launcher);
        assert_eq!(h.status(&places, "codex"), is("codex", true, true, false));
    }

    #[cfg(unix)]
    #[test]
    fn a_command_that_is_a_link_to_the_launcher_is_ours_by_its_whole_path_alone() {
        use std::os::unix::fs::symlink;
        let h = Home::new("ours-by-link");
        let launcher = h.write("home/app/bin/cpersona", "");
        let theirs = h.write("home/venv/bin/cpersona", "");
        for (link, to) in [
            ("home/.local/bin", &launcher),
            ("home/bin", &h.root.join("home/.local/bin/cpersona")),
            ("bin", &theirs),
            ("nowhere", &h.root.join("gone")),
        ] {
            fs::create_dir_all(h.root.join(link)).unwrap();
            symlink(to, h.root.join(link).join("cpersona")).unwrap();
        }
        let places = Places {
            launcher: Some(launcher),
            ..h.places()
        };
        let at = |rel: &str| h.root.join(rel).to_str().unwrap().to_owned();
        for (command, ours) in [
            (at("home/.local/bin/cpersona"), true),
            // Through another link, and with a folder spelled another way.
            (at("home/bin/cpersona"), true),
            (at("home/bin/../bin/cpersona"), true),
            (at("bin/cpersona"), false),
            (at("nowhere/cpersona"), false),
            // Which one it starts is not told here.
            ("cpersona".into(), false),
        ] {
            h.write(
                "home/.cursor/mcp.json",
                &mcp(serde_json::json!({ "memory": {"command": command} })),
            );
            let wanted = is("cursor", true, ours, !ours);
            assert_eq!(h.status(&places, "cursor"), wanted, "{command}");
        }
    }

    #[test]
    fn claude_code_reads_the_user_local_and_project_scopes() {
        let project = Home::new("project-folder");
        let project_dir = project.root.join("work");
        let h = Home::new("scopes");
        let user = r#"{"mcpServers":{"cpersona":{"command":"uvx","args":["cpersona"]}}}"#;
        h.write("home/.claude.json", user);
        assert_eq!(h.status(&h.places(), "code"), is("code", true, false, true));

        let local = format!(
            r#"{{"mcpServers":{{}},"projects":{{{:?}:{{"mcpServers":{{"mem":{{"command":"uvx","args":["cpersona"]}}}}}}}}}}"#,
            project_dir.to_str().unwrap()
        );
        h.write("home/.claude.json", &local);
        assert_eq!(h.status(&h.places(), "code"), is("code", true, false, true));

        let listed_only = format!(
            r#"{{"projects":{{{:?}:{{"mcpServers":{{}}}}}}}}"#,
            project_dir.to_str().unwrap()
        );
        h.write("home/.claude.json", &listed_only);
        assert_eq!(
            h.status(&h.places(), "code"),
            is("code", true, false, false)
        );
        project.write(
            "work/.mcp.json",
            r#"{"mcpServers":{"mem":{"command":"cpersona"}}}"#,
        );
        assert_eq!(h.status(&h.places(), "code"), is("code", true, false, true));
    }

    /// `{"projects":{"<folder>":{"mcpServers":<local>}}}` for each folder.
    fn projects(folders: &[(&Path, &str)]) -> String {
        let listed: Vec<String> = folders
            .iter()
            .map(|(folder, local)| {
                format!(r#"{:?}:{{"mcpServers":{local}}}"#, folder.to_str().unwrap())
            })
            .collect();
        format!(r#"{{"projects":{{{}}}}}"#, listed.join(","))
    }

    #[test]
    fn a_project_in_a_protected_folder_is_not_read_but_its_local_entry_is() {
        let project = Home::new("guarded-folder");
        let mcp = r#"{"mcpServers":{"mem":{"command":"cpersona"}}}"#;
        project.write("Desktop/work/.mcp.json", mcp);
        project.write("open/work/.mcp.json", mcp);
        let h = Home::new("guarded");
        let mut places = h.places();
        places.protected = vec![project.root.join("Desktop")];
        let guarded = project.root.join("Desktop/work");
        let open = project.root.join("open/work");

        h.write("home/.claude.json", &projects(&[(&open, "{}")]));
        assert_eq!(h.status(&places, "code"), is("code", true, false, true));

        // The file holds an entry, but the folder is not read: as written,
        // with its name in another case, or reached through `..`.
        for folder in [
            guarded.clone(),
            project.root.join("desktop/work"),
            project.root.join("open/../Desktop/work"),
        ] {
            h.write("home/.claude.json", &projects(&[(&folder, "{}")]));
            assert_eq!(
                h.status(&places, "code"),
                is("code", true, false, false),
                "{folder:?}"
            );
        }

        // The folder's local entry lives in ~/.claude.json and is still read.
        let local = r#"{"mem":{"command":"uvx","args":["cpersona"]}}"#;
        h.write("home/.claude.json", &projects(&[(&guarded, local)]));
        assert_eq!(h.status(&places, "code"), is("code", true, false, true));
    }

    #[cfg(unix)]
    #[test]
    fn a_project_file_the_system_refuses_is_skipped_not_unreadable() {
        use std::os::unix::fs::PermissionsExt;
        let project = Home::new("refused-folder");
        let file = project.write(
            "work/.mcp.json",
            r#"{"mcpServers":{"mem":{"command":"cpersona"}}}"#,
        );
        let h = Home::new("refused");
        h.write(
            "home/.claude.json",
            &projects(&[(&project.root.join("work"), "{}")]),
        );
        assert_eq!(h.status(&h.places(), "code"), is("code", true, false, true));

        fs::set_permissions(&file, fs::Permissions::from_mode(0o000)).unwrap();
        if fs::read(&file).is_ok() {
            return; // run by a user every file is open to
        }
        assert_eq!(
            h.status(&h.places(), "code"),
            is("code", true, false, false)
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn this_computers_protected_folders_are_the_ones_macos_asks_about() {
        let places = Places::of_this_computer(PathBuf::from("/Users/someone"));
        for folder in [
            "/Users/someone/Desktop/work",
            "/Users/someone/Documents/work",
            "/Users/someone/Downloads/work",
            "/Users/someone/Library/Mobile Documents/com~apple~CloudDocs/work",
            "/Users/someone/Library/CloudStorage/Drive/work",
            "/Users/someone/Library/Containers/app/work",
            "/Users/someone/Library/Group Containers/group/work",
            "/Volumes/Stick/work",
            "work",
        ] {
            assert!(!places.readable_project(Path::new(folder)), "{folder}");
        }
        for folder in ["/Users/someone/work", "/Users/someone/DesktopWork/x"] {
            assert!(places.readable_project(Path::new(folder)), "{folder}");
        }
    }

    #[test]
    fn an_empty_settings_file_is_an_empty_one_and_a_broken_one_is_unreadable() {
        let h = Home::new("empty-and-broken");
        h.write("home/.gemini/config/mcp_config.json", "");
        assert_eq!(h.status(&h.places(), "agy"), is("agy", true, false, false));
        h.write("home/.gemini/config/mcp_config.json", " \n");
        assert_eq!(h.status(&h.places(), "agy"), is("agy", true, false, false));

        // A file cut off half way, as while an app rewrites it: present, but
        // neither "no entry" nor "missing" is known.
        h.write("home/.claude.json", r#"{"mcpServers":{"cpersona":{"comm"#);
        let s = h.status(&h.places(), "code");
        assert!(s.present && s.unreadable && !s.ours && !s.other, "{s:?}");
        h.write("home/.grok/config.toml", "[mcp_servers.cpersona\ncommand=");
        let s = h.status(&h.places(), "grok");
        assert!(s.present && s.unreadable, "{s:?}");
    }

    #[test]
    fn a_project_file_that_is_not_json_is_skipped_not_unreadable() {
        let project = Home::new("broken-project-folder");
        let h = Home::new("broken-project-file");
        h.write(
            "home/.claude.json",
            &projects(&[(&project.root.join("work"), "{}")]),
        );
        for body in ["{\n  // mine\n  \"mcpServers\": {}\n}", "<<<<<<< ours\n{}"] {
            project.write("work/.mcp.json", body);
            let s = h.status(&h.places(), "code");
            assert_eq!(s, is("code", true, false, false), "{body}");
        }
    }

    #[test]
    fn the_lists_of_settings_are_those_of_the_cpersona_the_app_installs() {
        // When this fails, read CONNECTION_SETTINGS and EMPTY_IS_A_VALUE in the
        // cpersona/service.py of the version the app installs now, change
        // OF_A_CONNECTION and EMPTY_IS_A_VALUE to them, and then LISTS_READ_FROM.
        let installed = crate::provision::Wanted::shipped().cpersona;
        assert_eq!(installed, LISTS_READ_FROM);
    }

    #[test]
    fn codex_home_moves_codex_settings() {
        let h = Home::new("codex-home");
        h.write(
            "elsewhere/config.toml",
            "[mcp_servers.cpersona]\ncommand = \"uvx\"\nargs = [\"cpersona\"]\n",
        );
        let mut places = h.places();
        assert_eq!(h.status(&places, "codex"), is("codex", false, false, false));
        places.codex_home = Some(h.root.join("elsewhere"));
        assert_eq!(h.status(&places, "codex"), is("codex", true, false, true));
    }

    #[test]
    fn the_answer_carries_no_path_or_setting_value() {
        let h = Home::new("no-leak");
        h.write(
            "home/.claude.json",
            r#"{"mcpServers":{"cpersona":{"command":"uvx","args":["cpersona"],"env":{"CPERSONA_DB_PATH":"/home/someone/secret.db","TOKEN":"abc123"}}}}"#,
        );
        let json = serde_json::to_string(&status(&h.places())).unwrap();
        for leak in ["someone", "secret", "abc123", "uvx", "cpp-connections", "/"] {
            assert!(!json.contains(leak), "{leak} in {json}");
        }
        assert_eq!(
            serde_json::to_value(h.status(&h.places(), "code")).unwrap(),
            serde_json::json!({"id":"code","present":true,"ours":false,"other":true,"unreadable":false})
        );
    }

    /// An absolute path to a store under the temporary folder.
    fn db(h: &Home, name: &str) -> String {
        h.root
            .join("stores")
            .join(name)
            .to_string_lossy()
            .into_owned()
    }

    /// A JSON settings file holding `servers` as its MCP entries.
    fn mcp(servers: Json) -> String {
        serde_json::json!({ "mcpServers": servers }).to_string()
    }

    /// The env object of an entry that names `path` as its store.
    fn env(path: &str) -> Json {
        serde_json::json!({ "CPERSONA_DB_PATH": path, "TOKEN": "fixture-token-value" })
    }

    #[test]
    fn a_cpersona_entry_started_here_names_its_absolute_store_path() {
        let forms = [
            ("cpersona", "uvx", vec!["cpersona"]),
            ("memory", "uvx", vec!["cpersona@2.7.0"]),
            ("memory", "/src/.venv/bin/python", vec!["-m", "cpersona"]),
            ("memory", "python3.13", vec!["-m", "cpersona"]),
            ("memory", "pythonw", vec!["/src/CPersona/server.py"]),
            (
                "memory",
                "C:\\Python313\\PYTHON.EXE",
                vec!["-m", "cpersona"],
            ),
            ("memory", "py", vec!["-m", "cpersona"]),
            (
                "memory",
                "uv",
                vec!["run", "--directory", "/src/x", "cpersona"],
            ),
            ("memory", "pipx", vec!["run", "cpersona"]),
            ("memory", "/home/u/.local/bin/cpersona", vec![]),
            ("memory", "C:\\Scripts\\cpersona.exe", vec![]),
        ];
        for (name, command, args) in forms {
            let h = Home::new("named");
            let a = db(&h, "a.db");
            h.write(
                "home/.cursor/mcp.json",
                &mcp(serde_json::json!({
                    name: {"command": command, "args": args, "env": env(&a)},
                })),
            );
            assert_eq!(configured_stores(&h.places()), [a], "{command} {args:?}");
        }
    }

    #[test]
    fn an_entry_that_starts_the_launcher_names_its_store() {
        let h = Home::new("launcher-store");
        let a = db(&h, "a.db");
        // A file name no other rule knows, so only the launcher rule can match it.
        let launcher = h
            .root
            .join("home/Library/Application Support/app/start-memory");
        let settings = |more: &str| {
            format!(
                "[mcp_servers.cpersona]\ncommand = {:?}\n[mcp_servers.cpersona.env]\nCPERSONA_DB_PATH = {a:?}\n{more}",
                launcher.to_str().unwrap()
            )
        };
        h.write("home/.codex/config.toml", &settings(""));
        let mut places = h.places();
        // Without a launcher, the entry is another install by its name, but its
        // command is not one that starts CPersona here.
        assert!(configured_stores(&places).is_empty());
        places.launcher = Some(launcher.clone());
        assert_eq!(configured_stores(&places), [a.as_str()]);
    }

    #[test]
    fn codex_and_grok_store_paths_are_read_from_the_env_table() {
        let h = Home::new("toml-env");
        let (a, b) = (db(&h, "a.db"), db(&h, "b.db"));
        h.write(
            "home/.codex/config.toml",
            &format!(
                "[mcp_servers.cpersona]\ncommand = \"uvx\"\nargs = [\"cpersona\"]\n[mcp_servers.cpersona.env]\nTOKEN = \"fixture-token-value\"\nCPERSONA_DB_PATH = {a:?}\n"
            ),
        );
        h.write(
            "home/.grok/config.toml",
            &format!(
                "[mcp_servers.memory]\ncommand = \"python3\"\nargs = [\"-m\", \"cpersona\"]\nenv = {{ CPERSONA_DB_PATH = {b:?} }}\n"
            ),
        );
        assert_eq!(configured_stores(&h.places()), [a, b]);
    }

    #[test]
    fn each_claude_code_scope_names_stores_except_a_protected_project() {
        let project = Home::new("scope-folders");
        let open = project.root.join("open/work");
        let guarded = project.root.join("Desktop/work");
        let h = Home::new("scope-stores");
        let (user, local, shared, guarded_local, hidden) = (
            db(&h, "user.db"),
            db(&h, "local.db"),
            db(&h, "shared.db"),
            db(&h, "guarded-local.db"),
            db(&h, "hidden.db"),
        );
        let entry = |path: &str| serde_json::json!({"command": "uvx", "args": ["cpersona"], "env": env(path)});
        project.write(
            "open/work/.mcp.json",
            &mcp(serde_json::json!({ "m": entry(&shared) })),
        );
        project.write(
            "Desktop/work/.mcp.json",
            &mcp(serde_json::json!({ "m": entry(&hidden) })),
        );
        let settings = serde_json::json!({
            "mcpServers": { "cpersona": entry(&user) },
            "projects": {
                open.to_str().unwrap(): { "mcpServers": { "m": entry(&local) } },
                guarded.to_str().unwrap(): { "mcpServers": { "m": entry(&guarded_local) } },
            },
        });
        h.write("home/.claude.json", &settings.to_string());
        let mut places = h.places();
        places.protected = vec![project.root.join("Desktop")];
        let mut found = configured_stores(&places);
        // The user scope comes first; the folders follow in their names' order,
        // not the file's.
        assert_eq!(found.remove(0), user);
        found.sort();
        let mut expected = vec![local, shared, guarded_local];
        expected.sort();
        assert_eq!(found, expected);
    }

    #[test]
    fn the_other_apps_settings_name_stores_in_the_screens_order() {
        let h = Home::new("app-stores");
        let entry = |path: &str| {
            mcp(
                serde_json::json!({ "cpersona": {"command": "uvx", "args": ["cpersona"], "env": env(path)} }),
            )
        };
        let paths: Vec<String> = ["desktop", "cursor", "agy", "grok"]
            .iter()
            .map(|n| db(&h, &format!("{n}.db")))
            .collect();
        h.write(
            "home/Library/Application Support/Claude/claude_desktop_config.json",
            &entry(&paths[0]),
        );
        h.write("home/.cursor/mcp.json", &entry(&paths[1]));
        h.write("home/.gemini/config/mcp_config.json", &entry(&paths[2]));
        h.write(
            "home/.grok/config.toml",
            &format!(
                "[mcp_servers.cpersona]\ncommand = \"uvx\"\nargs = [\"cpersona\"]\nenv = {{ CPERSONA_DB_PATH = {:?} }}\n",
                paths[3]
            ),
        );
        assert_eq!(configured_stores(&h.places()), paths);
    }

    #[test]
    fn entries_that_do_not_tell_a_store_here_name_none() {
        let h = Home::new("not-named");
        let a = db(&h, "a.db");
        let uvx =
            |env: Json| serde_json::json!({"command": "uvx", "args": ["cpersona"], "env": env});
        let cases = [
            // Relative to the folder the AI app starts CPersona in.
            (
                "cpersona",
                uvx(serde_json::json!({ "CPERSONA_DB_PATH": "data/cpersona.db" })),
            ),
            // CPersona does not expand ~.
            (
                "cpersona",
                uvx(serde_json::json!({ "CPERSONA_DB_PATH": "~/.cpersona/a.db" })),
            ),
            (
                "cpersona",
                uvx(serde_json::json!({ "CPERSONA_DB_PATH": "" })),
            ),
            (
                "cpersona",
                uvx(serde_json::json!({ "CPERSONA_DB_PATH": 3 })),
            ),
            ("cpersona", uvx(serde_json::json!({ "TOKEN": a }))),
            (
                "cpersona",
                serde_json::json!({"command": "uvx", "args": ["cpersona"]}),
            ),
            // CPersona's relay to a remote server, as its instructions start it and
            // from a source checkout: it opens no store here, whatever its path says.
            (
                "cpersona",
                serde_json::json!({"command": "uvx", "args": ["--from", "cpersona", "python", "-m", "cpersona.proxy_stdio"], "env": { "CPERSONA_DB_PATH": a, "CPERSONA_REMOTE_URL": "https://memory.example/mcp" }}),
            ),
            (
                "cpersona",
                serde_json::json!({"command": "python3", "args": ["/src/cpersona/cpersona/proxy_stdio.py"], "env": env(&a)}),
            ),
            // It starts CPersona on another computer or in a container.
            (
                "memory",
                serde_json::json!({"command": "ssh", "args": ["host", "cpersona"], "env": env(&a)}),
            ),
            (
                "memory",
                serde_json::json!({"command": "/usr/bin/docker", "args": ["run", "cpersona"], "env": env(&a)}),
            ),
            (
                "memory",
                serde_json::json!({"command": "npx", "args": ["cpersona"], "env": env(&a)}),
            ),
            // A remote server reached by its address.
            (
                "cpersona",
                serde_json::json!({"type": "http", "url": "https://memory.example/mcp", "env": env(&a)}),
            ),
            // Not CPersona at all.
            (
                "files",
                serde_json::json!({"command": "uvx", "args": ["other-server"], "env": env(&a)}),
            ),
        ];
        for (name, entry) in &cases {
            h.write(
                "home/.cursor/mcp.json",
                &mcp(serde_json::json!({ *name: entry })),
            );
            assert!(configured_stores(&h.places()).is_empty(), "{name}: {entry}");
        }
        // The `cpersona` command does not read the relay's address setting: an entry
        // that carries one still opens its store here.
        h.write(
            "home/.cursor/mcp.json",
            &mcp(serde_json::json!({ "cpersona": uvx(serde_json::json!({ "CPERSONA_DB_PATH": a, "CPERSONA_REMOTE_URL": "https://memory.example/mcp" })) })),
        );
        assert_eq!(configured_stores(&h.places()), [a]);
    }

    #[test]
    fn a_store_named_by_two_apps_is_returned_once() {
        let h = Home::new("twice");
        let (a, b) = (db(&h, "a.db"), db(&h, "b.db"));
        let entry = |path: &str| serde_json::json!({"command": "uvx", "args": ["cpersona"], "env": env(path)});
        h.write(
            "home/Library/Application Support/Claude/claude_desktop_config.json",
            &mcp(serde_json::json!({ "cpersona": entry(&a) })),
        );
        h.write(
            "home/.cursor/mcp.json",
            &mcp(serde_json::json!({ "cpersona": entry(&b), "memory": entry(&a) })),
        );
        assert_eq!(configured_stores(&h.places()), [a.clone(), b]);
        // Spellings that differ only in case are two paths here: whether they name
        // one file is the file system's to tell, and the process screen asks it.
        let (upper, lower) = (db(&h, "Case.db"), db(&h, "case.db"));
        h.write(
            "home/.cursor/mcp.json",
            &mcp(serde_json::json!({ "cpersona": entry(&upper), "memory": entry(&lower) })),
        );
        assert_eq!(configured_stores(&h.places()), [a, upper, lower]);
    }

    #[test]
    fn a_store_is_told_to_have_no_service_only_where_every_entry_says_so() {
        let h = Home::new("old-stores");
        let a = db(&h, "a.db");
        let entry = |package: &str| serde_json::json!({"command": "uvx", "args": [package], "env": env(&a)});
        let old = |entries: serde_json::Value| {
            h.write("home/.cursor/mcp.json", &mcp(entries));
            let named = named_stores(&h.places());
            named
                .iter()
                .map(|n| (n.path == a, n.old))
                .collect::<Vec<_>>()
        };
        let one = |package: &str| old(serde_json::json!({ "cpersona": entry(package) }));
        assert_eq!(one("cpersona@2.6.9"), [(true, true)]);
        assert_eq!(one("cpersona==2.6.19"), [(true, true)]);
        assert_eq!(one("cpersona@2.7.0a1"), [(true, false)]);
        // A version that is not told is not taken for an old one.
        assert_eq!(one("cpersona"), [(true, false)]);
        for (first, second) in [
            ("cpersona@2.6.9", "cpersona"),
            ("cpersona", "cpersona@2.6.9"),
        ] {
            let both = serde_json::json!({ "cpersona": entry(first), "memory": entry(second) });
            assert_eq!(old(both), [(true, false)]);
        }
        // One that is turned off has nothing opened.
        let mut off = entry("cpersona");
        off["enabled"] = false.into();
        assert_eq!(old(serde_json::json!({ "cpersona": off })), []);
        let both = serde_json::json!({ "cpersona": off, "memory": entry("cpersona@2.6.9") });
        assert_eq!(old(both), [(true, true)]);
    }

    #[test]
    fn a_settings_file_that_cannot_be_read_names_nothing_and_stops_nothing() {
        let h = Home::new("unreadable-stores");
        let a = db(&h, "a.db");
        h.write("home/.claude.json", r#"{"mcpServers":{"cpersona":{"comm"#);
        h.write("home/.codex/config.toml", "[mcp_servers.cpersona\ncommand=");
        // A folder where a settings file should be.
        fs::create_dir_all(h.root.join("home/.gemini/config/mcp_config.json")).unwrap();
        h.write(
            "home/.cursor/mcp.json",
            &mcp(serde_json::json!({ "cpersona": {"command": "uvx", "args": ["cpersona"], "env": env(&a)} })),
        );
        assert_eq!(configured_stores(&h.places()), [a]);
    }

    #[test]
    fn the_status_answer_carries_no_store_path() {
        let h = Home::new("status-no-store");
        let a = db(&h, "a.db");
        h.write(
            "home/.cursor/mcp.json",
            &mcp(serde_json::json!({ "cpersona": {"command": "uvx", "args": ["cpersona"], "env": env(&a)} })),
        );
        let json = serde_json::to_string(&status(&h.places())).unwrap();
        assert!(
            !json.contains("a.db") && !json.contains("fixture-token-value"),
            "{json}"
        );
        // The same entry does name the store to the process screen.
        assert_eq!(configured_stores(&h.places()), [a]);
    }

    /// The setup shows a store and starts its service, and the AI apps' entries name one.
    /// By two rules these would sooner or later be two stores.
    #[test]
    fn one_rule_tells_which_store_the_app_uses() {
        fn rules(dir: &Path) -> usize {
            let files = fs::read_dir(dir).unwrap().map(|e| e.unwrap().path());
            let count = |path: PathBuf| match path.is_dir() {
                true => rules(&path),
                false => {
                    let text = fs::read_to_string(path).unwrap_or_default();
                    text.matches(concat!("store_to_", "name(\n    chosen: "))
                        .count()
                }
            };
            files.map(count).sum()
        }
        assert_eq!(rules(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src")), 1);
    }

    #[test]
    fn a_store_is_anothers_when_an_entry_of_another_install_opens_it_or_may() {
        let h = Home::new("others");
        let (a, b) = (db(&h, "a.db"), db(&h, "b.db"));
        let launcher = h.root.join("app/bin/cpersona");
        let places = Places {
            launcher: Some(launcher.clone()),
            ..h.places()
        };
        assert!(!others_open(&places, &a));
        let cases = [
            // The launcher's own entry, whatever its name.
            (
                serde_json::json!({"command": launcher, "env": env(&a)}),
                false,
            ),
            (
                serde_json::json!({"command": "uvx", "args": ["cpersona"], "env": env(&a)}),
                true,
            ),
            (
                serde_json::json!({"command": "uvx", "args": ["cpersona"], "env": env(&b)}),
                false,
            ),
            // Which store these open is not told.
            (
                serde_json::json!({"command": "uvx", "args": ["cpersona"]}),
                true,
            ),
            (
                serde_json::json!({"command": "ssh", "args": ["host", "cpersona"], "env": env(&b)}),
                true,
            ),
            // These open none here.
            (
                serde_json::json!({"type": "http", "url": "https://memory.example/mcp"}),
                false,
            ),
            (
                serde_json::json!({"command": "python3", "args": ["-m", "cpersona.proxy_stdio"]}),
                false,
            ),
        ];
        for (entry, others) in cases {
            h.write(
                "home/.cursor/mcp.json",
                &mcp(serde_json::json!({ "cpersona": entry })),
            );
            assert_eq!(others_open(&places, &a), others, "{entry}");
        }
        // A file that cannot be read may hold such an entry.
        h.write("home/.cursor/mcp.json", r#"{"mcpServers":{"cper"#);
        assert!(others_open(&places, &a));
    }
}
