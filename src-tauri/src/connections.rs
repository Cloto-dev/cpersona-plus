//! Which AI apps are on this computer, whether each one's MCP settings already
//! start CPersona, and which stores those settings have CPersona open. This file
//! only reads; [`write`] adds and removes CPersona+'s own entry. The settings files
//! hold other servers' environment values and tokens, and their paths hold the
//! user's name, so the answers carry nothing more than they need: a classification
//! per app for the connections screen, and for the process screen the store paths
//! CPersona's own entries name.

pub mod write;

use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde::Serialize;
use serde_json::Value as Json;
use write::Reason;

use crate::processes::same_file;
use crate::provision::Platform;
use crate::provision::terminal::{leads_to_launcher, program_in, same_name};
use crate::service::Settings;

/// One AI app, as the connections screen needs to know it.
#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
pub struct AppStatus {
    /// The app, by the screen's id: code, codex, desktop, cursor, agy or grok.
    pub id: &'static str,
    /// The app, its command or its settings are on this computer.
    pub present: bool,
    /// An MCP entry has the app start CPersona+'s own launcher.
    pub ours: bool,
    /// An MCP entry starts CPersona some other way (uvx, pip, a source checkout),
    /// reaches one on a server, or is named cpersona.
    pub other: bool,
    /// A settings file exists but could not be read as JSON or TOML; it may be
    /// in the middle of being rewritten, so "no entry" is not known.
    pub unreadable: bool,
}

/// Where to look. Everything is passed in, the system too, so tests point every place at a
/// temporary folder and never read this computer's own files.
#[derive(Clone)]
pub struct Places {
    pub on: Platform,
    /// The AI apps' places were looked up for this system; else nothing is written in any.
    pub confirmed: bool,
    pub home: PathBuf,
    /// Where the system has programs keep the user's settings: `~/Library/Application
    /// Support`, `$XDG_CONFIG_HOME` or `~/.config`, `%APPDATA%`.
    pub config: PathBuf,
    /// Where Windows has programs keep what belongs to this computer, `%LOCALAPPDATA%`.
    pub local: PathBuf,
    /// Folders that hold applications: bundles on macOS, `/usr` on Linux, and the folders
    /// Windows installs programs in.
    pub app_dirs: Vec<PathBuf>,
    /// Folders outside the home folder where package managers put commands.
    pub bin_dirs: Vec<PathBuf>,
    /// Claude Code's own folder when CLAUDE_CONFIG_DIR moves it from ~/.claude, and with it
    /// the settings file that is else beside that folder.
    pub claude_home: Option<PathBuf>,
    /// Codex's own folder when CODEX_HOME moves it from ~/.codex.
    pub codex_home: Option<PathBuf>,
    /// Grok Build's own folder when GROK_HOME moves it from ~/.grok.
    pub grok_home: Option<PathBuf>,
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
        Places {
            confirmed: cfg!(any(windows, target_os = "macos", target_os = "linux")),
            ..Places::on(Platform::HERE, home, |name| std::env::var_os(name))
        }
    }

    /// The places on a system of this kind, for the user whose folder is `home` and whose
    /// environment is `var`.
    pub fn on(on: Platform, home: PathBuf, var: impl Fn(&str) -> Option<OsString>) -> Places {
        let folder = |name: &str| var(name).filter(|v| !v.is_empty()).map(PathBuf::from);
        // One that is relative is so to a folder that is not known here.
        let whole = |name: &str| folder(name).filter(|dir| dir.is_absolute());
        let config = match on {
            Platform::Mac => home.join("Library/Application Support"),
            Platform::Linux => whole("XDG_CONFIG_HOME").unwrap_or_else(|| home.join(".config")),
            Platform::Windows => whole("APPDATA").unwrap_or_else(|| home.join("AppData/Roaming")),
        };
        let local = whole("LOCALAPPDATA").filter(|_| on == Platform::Windows);
        let local = local.unwrap_or_else(|| home.join("AppData/Local"));
        let app_dirs = match on {
            Platform::Mac => vec![PathBuf::from("/Applications"), home.join("Applications")],
            Platform::Linux => vec![PathBuf::from("/usr")],
            Platform::Windows => std::iter::once(local.join("Programs"))
                .chain(whole("ProgramFiles"))
                .collect(),
        };
        // Not where snaps have theirs ([`Places::passes_over`]).
        let bin_dirs = match on {
            Platform::Mac => vec!["/opt/homebrew/bin".into(), "/usr/local/bin".into()],
            Platform::Linux => vec![
                "/usr/local/bin".into(),
                "/usr/bin".into(),
                "/home/linuxbrew/.linuxbrew/bin".into(),
            ],
            Platform::Windows => vec![local.join("Microsoft/WinGet/Links")],
        };
        // Desktop, Documents, Downloads, iCloud Drive, other cloud drives,
        // other apps' data, and removable and network volumes.
        let protected = if on == Platform::Mac {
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
            on,
            confirmed: true,
            config,
            local,
            app_dirs,
            bin_dirs,
            claude_home: whole("CLAUDE_CONFIG_DIR"),
            codex_home: folder("CODEX_HOME"),
            grok_home: whole("GROK_HOME"),
            launcher: None,
            protected,
            home,
        }
    }

    /// The places on a system of this kind for a user whose folder is `home`, with every
    /// place outside it in the folder `root` instead.
    #[cfg(test)]
    pub(crate) fn under(on: Platform, root: &Path, home: PathBuf) -> Places {
        Places {
            app_dirs: vec![root.join("Applications")],
            bin_dirs: vec![root.join("bin")],
            protected: Vec::new(),
            ..Places::on(on, home, |_| None)
        }
    }

    pub fn claude_dir(&self) -> PathBuf {
        let moved = self.claude_home.clone();
        moved.unwrap_or_else(|| self.home.join(".claude"))
    }

    pub fn codex_dir(&self) -> PathBuf {
        let moved = self.codex_home.clone();
        moved.unwrap_or_else(|| self.home.join(".codex"))
    }

    pub fn grok_dir(&self) -> PathBuf {
        let moved = self.grok_home.clone();
        moved.unwrap_or_else(|| self.home.join(".grok"))
    }

    /// The variables that moved an AI app's own folder. Its command is given them, so that
    /// it edits the file that is read here.
    fn moved(&self) -> impl Iterator<Item = (OsString, OsString)> {
        [
            ("CLAUDE_CONFIG_DIR", &self.claude_home),
            ("CODEX_HOME", &self.codex_home),
            ("GROK_HOME", &self.grok_home),
        ]
        .into_iter()
        .filter_map(|(name, dir)| Some((name.into(), dir.as_ref()?.into())))
    }

    /// Where a command is put: the user's own bin folder, then the shared ones. Here and in
    /// every other list of commands, without the ending it has on Windows.
    fn commands(&self, name: &str) -> Vec<PathBuf> {
        std::iter::once(self.home.join(".local/bin"))
            .chain(self.bin_dirs.iter().cloned())
            .map(|dir| dir.join(name))
            .collect()
    }

    /// `path` in the folder npm puts what it installs for the user in on Windows. Elsewhere
    /// npm has no such folder by itself, and a terminal's `PATH` leads to the one it has.
    fn of_npm(&self, path: &str) -> Option<PathBuf> {
        let here = self.on == Platform::Windows;
        here.then(|| self.config.join("npm").join(path))
    }

    /// The command `name` in the folder winget keeps its package `id` in on Windows. winget
    /// links to it from the shared folder only for a user who may make links; for any other
    /// it adds this one to the user's `Path`.
    fn of_winget(&self, id: &str, name: &str) -> Option<PathBuf> {
        let here = self.on == Platform::Windows;
        let package = format!("{id}_Microsoft.Winget.Source_8wekyb3d8bbwe");
        let packages = self.local.join("Microsoft/WinGet/Packages");
        here.then(|| packages.join(package).join(name))
    }

    /// The program that the command `path` starts, with its ending.
    fn program(&self, path: &Path) -> Option<PathBuf> {
        program_in(self.on, path.parent()?, path.file_name()?.to_str()?)
    }

    fn has_command(&self, paths: &[PathBuf]) -> bool {
        let there = |path: &PathBuf| match self.on {
            Platform::Windows => self.program(path).is_some(),
            _ => path.exists(),
        };
        paths.iter().any(there)
    }

    /// Whether the commands in the folder `dir` that have an AI app's name are others.
    /// None of the apps comes from its maker as a snap that runs with its own home folder
    /// or puts a command here; those of the same name are other people's, and one of them
    /// would edit settings that are not read here. An older Claude Desktop has a `Claude.exe`
    /// where Windows keeps the names of packaged apps, which opens its window.
    fn passes_over(&self, dir: &Path) -> bool {
        let end: [&str; 2] = match self.on {
            Platform::Mac => return false,
            Platform::Linux => ["snap", "bin"],
            Platform::Windows => ["Microsoft", "WindowsApps"],
        };
        let mut last = dir.iter().rev().zip(end.iter().rev());
        dir.iter().count() >= end.len() && last.all(|(is, end)| is.eq_ignore_ascii_case(end))
    }

    /// Whether `program`, a command named `grok`, is another one: Debian, Homebrew and npm
    /// each have a package of that name that is not Grok Build. Its own leads to its folder,
    /// which an install by npm fills too, or to what npm, Homebrew or winget keeps for it.
    fn is_another_grok(&self, program: &Path) -> bool {
        // With the links followed: one folder can have more names, as /bin has.
        let real = |path: &Path| fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        let leads_to = real(program);
        let own = [self.grok_dir(), self.home.join(".grok")];
        let of_a_package = |part: std::path::Component| {
            let part = part.as_os_str().to_string_lossy();
            part == "@xai-official" || part == "grok-build" || part.starts_with("xAI.GrokBuild_")
        };
        !own.iter().any(|dir| leads_to.starts_with(real(dir)))
            && !leads_to.components().any(of_a_package)
    }

    /// A path in an application's folder or bundle, in each folder that holds them.
    fn in_apps(&self, path: &str) -> Vec<PathBuf> {
        self.app_dirs.iter().map(|d| d.join(path)).collect()
    }

    /// Whether one of these is there, `paths` being an application's on macOS, Linux and
    /// Windows, in that order.
    fn has_app(&self, paths: [&[&str]; 3]) -> bool {
        let [mac, linux, windows] = paths;
        let paths = match self.on {
            Platform::Mac => mac,
            Platform::Linux => linux,
            Platform::Windows => windows,
        };
        let mut there = paths.iter().flat_map(|path| self.in_apps(path));
        there.any(|path| path.exists())
    }

    /// A project folder, or a file, that can be read without a permission dialog:
    /// an absolute path with no `..`, outside every protected folder. Names
    /// are compared without case, as macOS's file system does. On Windows only one on a
    /// drive: another is on a server, which can be gone and is waited for then, or in WSL,
    /// which starts to give the file.
    pub fn readable_project(&self, folder: &Path) -> bool {
        let lower = |p: &Path| -> Vec<String> {
            p.components()
                .map(|c| c.as_os_str().to_string_lossy().to_lowercase())
                .collect()
        };
        let folder_parts = lower(folder);
        folder.is_absolute()
            && (self.on != Platform::Windows || on_a_drive(&folder.to_string_lossy()))
            && !folder
                .components()
                .any(|c| c == std::path::Component::ParentDir)
            && !self
                .protected
                .iter()
                .any(|d| folder_parts.starts_with(&lower(d)))
    }
}

/// Whether a path of Windows begins with a drive's letter, in its longer form too.
fn on_a_drive(path: &str) -> bool {
    let path = path.strip_prefix(r"\\?\").unwrap_or(path).as_bytes();
    matches!(path, [letter, b':', b'\\' | b'/', ..] if letter.is_ascii_alphabetic())
}

const DB_PATH: &str = "CPERSONA_DB_PATH";
/// The setting that names the server CPersona's relay reaches.
const REMOTE_URL: &str = "CPERSONA_REMOTE_URL";

/// What CPersona is given to relay to a registered server, before the server's id.
const TO_REMOTE: [&str; 2] = ["proxy", "--remote"];

/// The CPersona version the two lists below were read from. A test compares it with the
/// version the app installs, as the lists change from version to version.
#[cfg(test)]
const LISTS_READ_FROM: &str = "2.7.0b2";

/// The settings that describe one client's connection, in which the clients of a store
/// may differ: `CONNECTION_SETTINGS` of CPersona's `service.py`. Every other `CPERSONA_*`
/// and `EMBEDDING_*` setting is the store's, and CPersona refuses a client that gives
/// another one than the store's running service has.
///
/// CPersona 2.7.0b1 counts `CPERSONA_AGENT_ID` among the store's, so an AI app that is
/// pinned to that pre-release and gives it is refused once the app's CPersona runs the
/// store's service. That is known here only where that AI app had the service started
/// before: the service then has the setting, or CPersona noted it.
const OF_A_CONNECTION: [&str; 15] = [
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
    "CPERSONA_AGENT_ID",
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
        self.var_on(Platform::HERE, name)
    }

    fn var_on(&self, on: Platform, name: &str) -> Option<&str> {
        let mut env = self.env.iter();
        env.find(|(n, _)| same_name(on, n, name))
            .map(|(_, v)| v.as_str())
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

    /// The id of the registered server it has CPersona's relay reach.
    fn remote(&self) -> Option<&str> {
        let mut words = self.args.windows(TO_REMOTE.len() + 1);
        let words = words.find(|words| words.starts_with(&TO_REMOTE.map(str::to_owned)));
        words.map(|words| words[TO_REMOTE.len()].as_str())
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
        Some(rest) => home.join(rest.strip_prefix(std::path::is_separator)?),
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
    /// A copy another program of its maker keeps for itself, which can be an older one:
    /// taken when there is no other.
    last: Vec<PathBuf>,
}

/// An AI app as found: whether it is here, and each settings file its MCP
/// entries are read from, as read.
struct App {
    id: &'static str,
    present: bool,
    /// The user's own settings file, which holds for every folder.
    file: PathBuf,
    /// Why `file` is not surely the one the app reads now, so that nothing is written.
    unplaced: Option<Reason>,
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

    /// Whether an entry of ours is there, whether or not the app can start it.
    fn holds_ours(&self, launcher: Option<&Path>) -> bool {
        self.reads.iter().any(|read| match read {
            Read::Entries(entries) => {
                let mut kinds = entries.iter().map(|e| classify(e, launcher));
                kinds.any(|kind| kind == Some(Kind::Ours))
            }
            Read::Absent | Read::Unreadable => false,
        })
    }

    /// Whether the app cuts the command of `e` at a space and so starts nothing: it does that
    /// to one without arguments, where an entry of ours has to give one ([`write::given`]).
    /// Earlier builds wrote such entries.
    fn cuts(&self, e: &Entry) -> bool {
        let spaced = |command: &String| command.contains(char::is_whitespace);
        !write::given(self.id).is_empty()
            && e.args.is_empty()
            && e.command.as_ref().is_some_and(spaced)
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
                            Some(Kind::Ours) => status.ours |= !self.cuts(e),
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
    let name = file_name(command).to_lowercase();
    name.strip_suffix(".exe").unwrap_or(&name) == "cpersona"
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

/// CPersona's relay to a remote server: `cpersona proxy --remote <id>` to one that is
/// registered here, or `python -m cpersona.proxy_stdio` or a source checkout's
/// `proxy_stdio.py` to one the entry gives the address of.
fn starts_relay(e: &Entry) -> bool {
    e.remote().is_some()
        || e.args
            .iter()
            .any(|arg| arg == "cpersona.proxy_stdio" || file_name(arg) == "proxy_stdio.py")
}

/// The AI apps, by their ids, whose settings start CPersona's relay to registered servers, be
/// it in one folder only, each with the ids of those.
pub fn apps_on_servers(places: &Places) -> Vec<(&'static str, Vec<String>)> {
    let on = |app: &App| {
        let entries = app.reads.iter().flat_map(|read| match read {
            Read::Entries(entries) => entries.as_slice(),
            Read::Absent | Read::Unreadable => &[],
        });
        let ids: Vec<_> = entries
            .filter_map(|e| Some(e.remote()?.to_owned()))
            .collect();
        (!ids.is_empty()).then_some((app.id, ids))
    };
    apps(places).iter().filter_map(on).collect()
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
    let folder = p.claude_home.as_ref().unwrap_or(&p.home);
    let file = folder.join(".claude.json");
    let mut known = p.commands("claude");
    known.extend(p.of_winget("Anthropic.ClaudeCode", "claude"));
    // The program itself, before the batch file beside it that starts it.
    known.extend(p.of_npm("node_modules/@anthropic-ai/claude-code/bin/claude"));
    known.extend(p.of_npm("claude"));
    known.push(p.home.join(".claude/local/claude"));
    let present = file.exists() || p.has_command(&known);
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
        unplaced: None,
        cli: Some(Cli {
            name: "claude",
            known,
            last: Vec::new(),
        }),
        plugins: Some(p.claude_dir().join("settings.json")),
        reads,
        connector_seen,
    }
}

/// The ChatGPT app carries Codex's command. On macOS that is in a folder of its own in later
/// versions, and one file in earlier ones. On Windows the app makes a copy outside its
/// package, as no other program may start the one in it, in a folder named by its contents.
/// It uses the settings of Codex, so it is Codex being here too.
fn codex(p: &Places) -> App {
    let dir = p.codex_dir();
    let mut known = p.commands("codex");
    let mut last = Vec::new();
    match p.on {
        Platform::Mac => {
            known.extend(p.in_apps("ChatGPT.app/Contents/Resources/codex-cli/bin/codex"));
            known.extend(p.in_apps("ChatGPT.app/Contents/Resources/codex-cli"));
        }
        Platform::Linux => last.extend(p.in_apps("lib/chatgpt/resources/codex")),
        Platform::Windows => {
            known.insert(0, p.local.join("Programs/OpenAI/Codex/bin/codex"));
            // This package's program is not named by its command.
            for machine in ["x86_64", "aarch64"] {
                let name = format!("codex-{machine}-pc-windows-msvc");
                known.extend(p.of_winget("OpenAI.Codex", &name));
            }
            known.extend(p.of_npm("codex"));
            let copies = fs::read_dir(p.local.join("OpenAI/Codex/bin"));
            let copies = copies.into_iter().flatten().flatten();
            let made = |copy: &PathBuf| -> Option<SystemTime> {
                fs::metadata(p.program(copy)?).ok()?.modified().ok()
            };
            last.extend(copies.map(|dir| dir.path().join("codex")).max_by_key(made));
        }
    }
    let app = p.has_app([&[], &["bin/chatgpt"], &[]])
        || p.local.join("Packages/OpenAI.Codex_2p2nqsd0c76g0").is_dir();
    let file = dir.join("config.toml");
    App {
        id: "codex",
        present: dir.exists() || app || p.has_command(&known) || p.has_command(&last),
        reads: vec![toml_servers(&file)],
        plugins: Some(file.clone()),
        file,
        unplaced: None,
        cli: Some(Cli {
            name: "codex",
            known,
            last,
        }),
        connector_seen: false,
    }
}

const DESKTOP_SETTINGS: &str = "claude_desktop_config.json";
/// The names Windows has for the packages Claude Desktop comes in: that of the download page
/// and of winget, and that of the Microsoft Store.
const DESKTOP_PACKAGES: [&str; 2] = ["Claude_pzs8sxrjxfjjc", "AnthropicPBC.Claude_fnn82j28hfe8t"];

/// The settings Claude Desktop reads, and why nothing may be written there if so. On Linux
/// only the package that puts this entry in the desktop's menu is its maker's.
fn claude_desktop(p: &Places) -> App {
    let documented = p.config.join("Claude").join(DESKTOP_SETTINGS);
    // The file it reads, as far as that is known.
    let (here, read, unplaced) = match p.on {
        Platform::Mac => (
            p.has_app([&["Claude.app"], &[], &[]]),
            Some(documented),
            None,
        ),
        Platform::Linux => {
            let entry = "share/applications/com.anthropic.Claude.desktop";
            let theirs = p.has_app([&[], &[entry], &[]]);
            let own = !run_by_a_company(&p.config);
            let unplaced = (!theirs || !own).then_some(Reason::Unsupported);
            (theirs, own.then_some(documented), unplaced)
        }
        Platform::Windows => match desktop_on_windows(p, documented) {
            None => (false, None, None),
            Some(Ok(file)) => (true, Some(file), None),
            Some(Err(why)) => (true, None, Some(why)),
        },
    };
    App {
        id: "desktop",
        present: here || read.as_ref().is_some_and(|file| file.exists()),
        reads: read.iter().map(|file| json_servers(file)).collect(),
        file: read.unwrap_or_default(),
        unplaced,
        cli: None,
        plugins: None,
        connector_seen: false,
    }
}

/// Whether Claude Desktop is run by a company's own settings, which it then keeps beside its
/// usual folder, in `folder`: it reads its servers there and not in the usual file.
fn run_by_a_company(folder: &Path) -> bool {
    match read_json(&folder.join("Claude-3p").join(DESKTOP_SETTINGS)) {
        Ok(None) => false,
        Ok(Some(settings)) => settings.get("deploymentMode") != Some(&Json::from("1p")),
        Err(()) => true,
    }
}

/// The settings file Claude Desktop reads on Windows, or why that is not known; None when
/// the app is not here. The one its instructions name, `documented`, is that of the `.exe`
/// form alone. A packaged app is given a copy of the user's folders of its own, and a file
/// another program writes there is not seen by it while the copy has one; later versions
/// moved all of it out again, to a folder named by the package.
///
/// It goes by what is there now and is asked again before each write and after it, as the
/// app moves its files when it starts. The first of these that holds:
///
/// | What is there | The file |
/// | --- | --- |
/// | both packages; a home folder on a server; signs of a copy that may or may not be read | not known |
/// | an `.exe` form beside the package, unless both read the user's own file | not known: the user can open either |
/// | `Claude-Data` with the package's folder | the one in it, there or not |
/// | the package's own copy | that one |
/// | the user's own one, as an `.exe` form left it | that one |
/// | none of them | none yet: the app has to be opened first. One made for it would have it take the wrong folder for its own |
///
/// The Store's package was only seen to read the one in `Claude-Data`, so it is written to
/// only there. An `.exe` form that was removed leaves its folder, but not its program.
fn desktop_on_windows(p: &Places, documented: PathBuf) -> Option<Result<PathBuf, Reason>> {
    let packages = p.local.join("Packages");
    let here = DESKTOP_PACKAGES.map(|name| packages.join(name).is_dir());
    let exe = p.local.join("AnthropicClaude/claude.exe").is_file();
    let name = match here {
        [false, false] => {
            return exe.then(|| match run_by_a_company(&p.local) {
                true => Err(Reason::Unsupported),
                false => Ok(documented),
            });
        }
        [true, true] => return Some(Err(Reason::Unsupported)),
        [true, false] => DESKTOP_PACKAGES[0],
        [false, true] => DESKTOP_PACKAGES[1],
    };
    let copies = packages.join(name).join("LocalCache");
    let own = Path::new("Claude-Data").join(name.to_lowercase());
    let config = p.config.to_string_lossy();
    if config.starts_with(r"\\")
        || config.starts_with("//")
        || copies.join("Local").join(&own).exists()
        || run_by_a_company(&p.local)
        // Before Windows 11 a package has this folder in its own copy too.
        || run_by_a_company(&copies.join("Local"))
    {
        return Some(Err(Reason::Unsupported));
    }
    let moved = p.local.join(own);
    let copy = copies.join("Roaming/Claude").join(DESKTOP_SETTINGS);
    let read = if moved.is_dir() {
        Ok(moved.join(DESKTOP_SETTINGS))
    } else {
        let mut files = [&copy, &documented].into_iter();
        match files.find(|file| file.is_file()) {
            Some(file) if name == DESKTOP_PACKAGES[0] => Ok(file.clone()),
            Some(_) => Err(Reason::Unsupported),
            None => Err(Reason::NotOpened),
        }
    };
    Some(match read {
        Ok(file) if exe && file != documented => Err(Reason::Unsupported),
        read => read,
    })
}

/// The editor, its command line tool (`cursor-agent`, which reads the same
/// settings) or its settings folder. Neither of its commands adds an entry.
fn cursor(p: &Places) -> App {
    let dir = p.home.join(".cursor");
    let file = dir.join("mcp.json");
    let app = p.has_app([
        &["Cursor.app"],
        &["bin/cursor", "share/cursor/cursor"],
        &["cursor/Cursor.exe"],
    ]);
    // Grok Build's installer has its own command answer to the tool's name too, where that
    // is free.
    let groks = fs::canonicalize(p.grok_dir());
    let is_groks = |tool: &PathBuf| match (fs::canonicalize(tool), &groks) {
        (Ok(real), Ok(groks)) => real.starts_with(groks),
        _ => false,
    };
    let mut tools = p.commands("cursor-agent");
    tools.push(p.local.join("cursor-agent/cursor-agent"));
    tools.retain(|tool| !is_groks(tool));
    let present =
        app || p.has_command(&p.commands("cursor")) || p.has_command(&tools) || dir.exists();
    App {
        id: "cursor",
        present,
        reads: vec![json_servers(&file)],
        file,
        unplaced: None,
        cli: None,
        plugins: None,
        connector_seen: false,
    }
}

/// ~/.gemini is shared with other tools, so only Antigravity's own settings
/// file, command or application tell that it is here.
fn antigravity(p: &Places) -> App {
    let file = p.home.join(".gemini/config/mcp_config.json");
    let mut known = p.commands("agy");
    if p.on == Platform::Windows {
        known.insert(0, p.local.join("agy/bin/agy"));
        known.extend(p.of_winget("Google.AntigravityCLI", "agy"));
    }
    let app = p.has_app([
        &["Antigravity.app"],
        &["bin/antigravity-app"],
        &[
            "antigravity/Antigravity.exe",
            "Antigravity IDE/Antigravity IDE.exe",
        ],
    ]);
    App {
        id: "agy",
        present: app || p.has_command(&known) || file.exists(),
        reads: vec![json_servers(&file)],
        file,
        unplaced: None,
        // `agy` can add a server too, but the application comes without it, and any command
        // of it can start its updater. All of Antigravity reads this one documented file.
        cli: None,
        plugins: None,
        connector_seen: false,
    }
}

fn grok(p: &Places) -> App {
    let dir = p.grok_dir();
    let file = dir.join("config.toml");
    // Where it was installed before GROK_HOME was set, it stays.
    let mut known = vec![dir.join("bin/grok"), p.home.join(".grok/bin/grok")];
    known.extend(p.commands("grok"));
    known.extend(p.of_winget("xAI.GrokBuild", "grok"));
    known.retain(|command| {
        let found = p.program(command);
        !p.is_another_grok(found.as_deref().unwrap_or(command))
    });
    App {
        id: "grok",
        present: file.exists() || p.has_command(&known),
        reads: vec![toml_servers(&file)],
        file,
        unplaced: None,
        cli: Some(Cli {
            name: "grok",
            known,
            last: Vec::new(),
        }),
        plugins: None,
        connector_seen: false,
    }
}

/// Every AI app the connections screen lists, in the screen's order.
fn apps(p: &Places) -> [App; 6] {
    let found = [
        claude_code(p),
        codex(p),
        claude_desktop(p),
        cursor(p),
        antigravity(p),
        grok(p),
    ];
    found.map(|app| App {
        unplaced: match p.confirmed {
            true => app.unplaced,
            false => Some(Reason::Unsupported),
        },
        ..app
    })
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
            self.places_on(Platform::HERE)
        }

        fn places_on(&self, on: Platform) -> Places {
            Places::under(on, &self.root, self.root.join("home"))
        }

        /// Writes Claude Desktop's settings where it reads them on this system.
        fn write_desktops(&self, body: &str) {
            if cfg!(windows) {
                self.write("home/AppData/Local/AnthropicClaude/claude.exe", "");
            } else if cfg!(target_os = "linux") {
                self.write(DESKTOPS_LINUX_ENTRY, "");
            }
            let file = self.places().config.join("Claude").join(DESKTOP_SETTINGS);
            self.write(
                file.strip_prefix(&self.root).unwrap().to_str().unwrap(),
                body,
            );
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

    const DESKTOPS_LINUX_ENTRY: &str =
        "Applications/share/applications/com.anthropic.Claude.desktop";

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

    const SYSTEMS: [Platform; 3] = [Platform::Mac, Platform::Linux, Platform::Windows];

    #[test]
    fn each_app_is_found_by_its_own_signal() {
        let everywhere = [
            ("code", "home/.claude.json"),
            ("codex", "home/.codex/config.toml"),
            ("cursor", "home/.cursor/mcp.json"),
            ("agy", "home/.gemini/config/mcp_config.json"),
            ("grok", "home/.grok/config.toml"),
        ];
        let but_on_windows = [
            ("code", "home/.local/bin/claude"),
            ("codex", "bin/codex"),
            ("cursor", "home/.local/bin/cursor-agent"),
            ("agy", "home/.local/bin/agy"),
            ("grok", "home/.grok/bin/grok"),
        ];
        let mac = [
            (
                "codex",
                "Applications/ChatGPT.app/Contents/Resources/codex-cli",
            ),
            ("desktop", "Applications/Claude.app/Contents/Info.plist"),
            ("cursor", "Applications/Cursor.app/Contents/Info.plist"),
            ("agy", "Applications/Antigravity.app/Contents/Info.plist"),
        ];
        let linux = [
            ("codex", "Applications/bin/chatgpt"),
            ("codex", "Applications/lib/chatgpt/resources/codex"),
            ("desktop", DESKTOPS_LINUX_ENTRY),
            ("cursor", "Applications/bin/cursor"),
            ("cursor", "Applications/share/cursor/cursor"),
            ("agy", "Applications/bin/antigravity-app"),
        ];
        let windows = [
            ("code", "home/.local/bin/claude.exe"),
            ("code", "bin/claude.exe"),
            ("code", "home/AppData/Roaming/npm/claude.cmd"),
            (
                "code",
                "home/AppData/Local/Microsoft/WinGet/Packages/\
                 Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe/claude.exe",
            ),
            (
                "codex",
                "home/AppData/Local/Programs/OpenAI/Codex/bin/codex.exe",
            ),
            ("codex", "home/AppData/Roaming/npm/codex.cmd"),
            (
                "codex",
                "home/AppData/Local/Microsoft/WinGet/Packages/\
                 OpenAI.Codex_Microsoft.Winget.Source_8wekyb3d8bbwe/\
                 codex-x86_64-pc-windows-msvc.exe",
            ),
            (
                "codex",
                "home/AppData/Local/OpenAI/Codex/bin/3f2a/codex.exe",
            ),
            (
                "codex",
                "home/AppData/Local/Packages/OpenAI.Codex_2p2nqsd0c76g0/x",
            ),
            ("desktop", "home/AppData/Local/AnthropicClaude/claude.exe"),
            (
                "desktop",
                "home/AppData/Local/Packages/Claude_pzs8sxrjxfjjc/x",
            ),
            (
                "desktop",
                "home/AppData/Local/Packages/AnthropicPBC.Claude_fnn82j28hfe8t/x",
            ),
            ("cursor", "Applications/cursor/Cursor.exe"),
            ("cursor", "home/AppData/Local/cursor-agent/cursor-agent.cmd"),
            ("agy", "home/AppData/Local/agy/bin/agy.exe"),
            ("agy", "Applications/antigravity/Antigravity.exe"),
            ("agy", "Applications/Antigravity IDE/Antigravity IDE.exe"),
            (
                "agy",
                "home/AppData/Local/Microsoft/WinGet/Packages/\
                 Google.AntigravityCLI_Microsoft.Winget.Source_8wekyb3d8bbwe/agy.exe",
            ),
            ("grok", "home/.grok/bin/grok.exe"),
            (
                "grok",
                "home/AppData/Local/Microsoft/WinGet/Packages/\
                 xAI.GrokBuild_Microsoft.Winget.Source_8wekyb3d8bbwe/grok.exe",
            ),
        ];
        let with = |more: &[(&'static str, &'static str)]| [&but_on_windows, more].concat();
        for (on, more) in [
            (Platform::Mac, with(&mac)),
            (Platform::Linux, with(&linux)),
            (Platform::Windows, windows.to_vec()),
        ] {
            for (id, file) in everywhere.into_iter().chain(more) {
                let h = Home::new(&format!("signal-{on:?}-{id}"));
                h.write(file, "");
                for s in status(&h.places_on(on)) {
                    assert_eq!(s.present, s.id == id, "{on:?}: {file} made {} here", s.id);
                    assert!(!s.unreadable, "{on:?}: {file}: {s:?}");
                }
            }
        }
    }

    #[test]
    fn what_is_no_program_or_another_systems_app_does_not_tell_that_an_app_is_here() {
        for (on, file) in [
            // What npm puts beside each command, for the shells of other systems.
            (Platform::Windows, "home/AppData/Roaming/npm/claude"),
            (Platform::Windows, "home/AppData/Roaming/npm/claude.ps1"),
            // An older Claude Desktop's folder after it was removed.
            (
                Platform::Windows,
                "home/AppData/Local/AnthropicClaude/.dead",
            ),
            (
                Platform::Windows,
                "home/AppData/Local/Claude-Data/claude_pzs8sxrjxfjjc/x",
            ),
            (
                Platform::Windows,
                "home/AppData/Roaming/Claude/claude_desktop_config.json",
            ),
            (Platform::Windows, "Applications/Cursor.app/x"),
            (Platform::Linux, "Applications/Cursor.app/x"),
            // Another program of that name.
            (Platform::Linux, "bin/grok"),
            (Platform::Linux, "home/.local/bin/grok"),
            (Platform::Windows, "home/AppData/Roaming/npm/grok.cmd"),
            (Platform::Linux, "home/AppData/Roaming/npm/claude.cmd"),
            (Platform::Mac, "Applications/bin/cursor"),
        ] {
            let h = Home::new("no-signal");
            h.write(file, "{}");
            for s in status(&h.places_on(on)) {
                assert!(!s.present, "{on:?}: {file} made {} here", s.id);
            }
        }
    }

    #[cfg(unix)]
    #[test]
    fn grok_builds_own_link_named_like_cursors_tool_is_not_cursor() {
        use std::os::unix::fs::symlink;
        let h = Home::new("borrowed-name");
        let groks = h.write("home/.grok/bin/grok", "");
        fs::create_dir_all(h.root.join("home/.local/bin")).unwrap();
        let tool = h.root.join("home/.local/bin/cursor-agent");
        symlink(groks, &tool).unwrap();
        assert!(!h.status(&h.places(), "cursor").present);
        fs::remove_file(&tool).unwrap();
        symlink(h.write("home/.local/share/cursor-agent/x", ""), &tool).unwrap();
        assert!(h.status(&h.places(), "cursor").present);
    }

    /// The file an app reads, and why nothing may be written there.
    fn place(p: &Places, id: &str) -> (PathBuf, Option<Reason>) {
        let app = apps(p).into_iter().find(|app| app.id == id).unwrap();
        (app.file, app.unplaced)
    }

    #[test]
    fn each_systems_folders_are_where_the_system_says() {
        // Compared part by part, so `/` stands for the system's own.
        let home = std::env::temp_dir().join("cpp Ünï");
        let at = |rel: &str| home.join(rel);
        let here = std::env::temp_dir().join("else");
        let said = |names: &'static [&'static str]| {
            let here = here.clone();
            move |name: &str| names.contains(&name).then(|| here.join(name).into())
        };
        let none = |on| Places::on(on, home.clone(), |_| None);
        let all = |on| {
            let names = &[
                "XDG_CONFIG_HOME",
                "APPDATA",
                "LOCALAPPDATA",
                "ProgramFiles",
                "CLAUDE_CONFIG_DIR",
                "CODEX_HOME",
                "GROK_HOME",
            ];
            Places::on(on, home.clone(), said(names))
        };

        assert_eq!(
            none(Platform::Mac).config,
            at("Library/Application Support")
        );
        assert_eq!(none(Platform::Linux).config, at(".config"));
        assert_eq!(none(Platform::Windows).config, at("AppData/Roaming"));
        assert_eq!(none(Platform::Windows).local, at("AppData/Local"));
        // Only its own system's variable moves a folder.
        assert_eq!(all(Platform::Mac).config, none(Platform::Mac).config);
        assert_eq!(all(Platform::Linux).config, here.join("XDG_CONFIG_HOME"));
        assert_eq!(all(Platform::Windows).config, here.join("APPDATA"));
        assert_eq!(all(Platform::Windows).local, here.join("LOCALAPPDATA"));
        assert_eq!(
            all(Platform::Windows).app_dirs,
            [
                here.join("LOCALAPPDATA/Programs"),
                here.join("ProgramFiles")
            ]
        );
        assert_eq!(all(Platform::Linux).app_dirs, [PathBuf::from("/usr")]);
        let snaps = Path::new("/snap/bin");
        assert!(!none(Platform::Linux).bin_dirs.iter().any(|d| d == snaps));

        for on in SYSTEMS {
            let (bare, moved) = (none(on), all(on));
            for (id, own, elsewhere) in [
                ("code", ".claude.json", "CLAUDE_CONFIG_DIR/.claude.json"),
                ("codex", ".codex/config.toml", "CODEX_HOME/config.toml"),
                ("grok", ".grok/config.toml", "GROK_HOME/config.toml"),
            ] {
                assert_eq!(place(&bare, id), (at(own), None), "{on:?} {id}");
                assert_eq!(place(&moved, id), (here.join(elsewhere), None), "{on:?}");
            }
            // Nothing moves these two.
            for (id, own) in [
                ("cursor", ".cursor/mcp.json"),
                ("agy", ".gemini/config/mcp_config.json"),
            ] {
                assert_eq!(place(&moved, id), (at(own), None), "{on:?} {id}");
            }
            let plugins = |p: &Places| claude_code(p).plugins.unwrap();
            assert_eq!(plugins(&bare), at(".claude/settings.json"));
            let elsewhere = here.join("CLAUDE_CONFIG_DIR/settings.json");
            assert_eq!(plugins(&moved), elsewhere);

            // A relative folder is one to the folder this app runs in.
            let relative = Places::on(on, home.clone(), |_| Some("some/where".into()));
            assert_eq!(place(&relative, "code"), (at(".claude.json"), None));
            assert_eq!(place(&relative, "grok"), (at(".grok/config.toml"), None));
            assert_eq!(relative.config, bare.config, "{on:?}");
            // An empty one is none.
            let empty = Places::on(on, home.clone(), |_| Some("".into()));
            assert_eq!(empty.config, bare.config);
            assert_eq!(empty.codex_home, None);
        }
    }

    const PACKAGE: &str = "Claude_pzs8sxrjxfjjc";
    const STORES: &str = "AnthropicPBC.Claude_fnn82j28hfe8t";

    /// Claude Desktop's settings on Windows, for each thing that was seen to be there
    /// together: the files as they are, and where it reads, as a path or a reason.
    #[test]
    fn claude_desktop_on_windows_is_read_where_it_is_kept_now() {
        let local = "home/AppData/Local";
        let real = "home/AppData/Roaming/Claude/claude_desktop_config.json";
        let of = |name: &str, rest: &str| format!("{local}/Packages/{name}/{rest}");
        let copy = |name| of(name, "LocalCache/Roaming/Claude/claude_desktop_config.json");
        let moved = |name: &str| format!("{local}/Claude-Data/{}", name.to_lowercase());
        let moved_file = |name| format!("{}/claude_desktop_config.json", moved(name));
        let exe = format!("{local}/AnthropicClaude/claude.exe");
        let here = |name| of(name, "x");
        let company = format!("{local}/Claude-3p/claude_desktop_config.json");
        let not_known = || Err(Reason::Unsupported);
        let cases: Vec<(&str, Vec<String>, Result<String, Reason>)> = vec![
            ("exe form", vec![exe.clone()], Ok(real.into())),
            (
                "exe form with settings",
                vec![exe.clone(), real.into()],
                Ok(real.into()),
            ),
            (
                "package, never opened",
                vec![here(PACKAGE)],
                Err(Reason::NotOpened),
            ),
            // The folder of the copy stays when its files have moved, and says nothing.
            (
                "package, only a folder of the copy",
                vec![of(PACKAGE, "LocalCache/Roaming/Claude/.user-data-left.x")],
                Err(Reason::NotOpened),
            ),
            (
                "package after the exe form",
                vec![here(PACKAGE), real.into()],
                Ok(real.into()),
            ),
            (
                "package whose copy has settings",
                vec![copy(PACKAGE)],
                Ok(copy(PACKAGE)),
            ),
            (
                "the copy counts before the user's own",
                vec![copy(PACKAGE), real.into()],
                Ok(copy(PACKAGE)),
            ),
            (
                "package after its move, no settings yet",
                vec![here(PACKAGE), format!("{}/x", moved(PACKAGE))],
                Ok(moved_file(PACKAGE)),
            ),
            (
                "the moved one counts before both others",
                vec![moved_file(PACKAGE), copy(PACKAGE), real.into()],
                Ok(moved_file(PACKAGE)),
            ),
            // What the exe form leaves when it is removed, its program not among it.
            (
                "an exe form left behind",
                vec![
                    format!("{local}/AnthropicClaude/.dead"),
                    format!("{local}/AnthropicClaude/Update.exe"),
                    format!("{local}/AnthropicClaude/app-1.0.0/claude.exe"),
                    moved_file(PACKAGE),
                    here(PACKAGE),
                    real.into(),
                ],
                Ok(moved_file(PACKAGE)),
            ),
            // Each reads a file of its own, and the user can open either.
            (
                "both forms, the package after its move",
                vec![exe.clone(), moved_file(PACKAGE), here(PACKAGE)],
                not_known(),
            ),
            (
                "both forms, the package after its move and without settings",
                vec![exe.clone(), format!("{}/x", moved(PACKAGE)), here(PACKAGE)],
                not_known(),
            ),
            (
                "both forms, the package with a copy",
                vec![exe.clone(), copy(PACKAGE), real.into()],
                not_known(),
            ),
            (
                "both forms, which read one file",
                vec![exe.clone(), here(PACKAGE), real.into()],
                Ok(real.into()),
            ),
            (
                "both forms, neither opened yet",
                vec![exe.clone(), here(PACKAGE)],
                Err(Reason::NotOpened),
            ),
            (
                "the other package's moved folder is not this one's",
                vec![here(PACKAGE), moved_file(STORES)],
                Err(Reason::NotOpened),
            ),
            (
                "Store, moved",
                vec![here(STORES), format!("{}/x", moved(STORES))],
                Ok(moved_file(STORES)),
            ),
            ("Store, its copy", vec![copy(STORES)], not_known()),
            (
                "Store after the exe form",
                vec![here(STORES), real.into()],
                not_known(),
            ),
            (
                "Store, never opened",
                vec![here(STORES)],
                Err(Reason::NotOpened),
            ),
            (
                "both packages",
                vec![here(PACKAGE), here(STORES), moved_file(PACKAGE)],
                not_known(),
            ),
            (
                "a moved folder in the package",
                vec![
                    moved_file(PACKAGE),
                    of(
                        PACKAGE,
                        "LocalCache/Local/Claude-Data/claude_pzs8sxrjxfjjc/x",
                    ),
                ],
                not_known(),
            ),
            (
                "run by a company",
                vec![moved_file(PACKAGE), here(PACKAGE), company.clone()],
                not_known(),
            ),
            (
                "run by a company, on an earlier Windows",
                vec![
                    moved_file(PACKAGE),
                    of(
                        PACKAGE,
                        "LocalCache/Local/Claude-3p/claude_desktop_config.json",
                    ),
                ],
                not_known(),
            ),
            (
                "exe form run by a company",
                vec![exe, real.into(), company],
                not_known(),
            ),
        ];
        let entry = mcp(serde_json::json!({"memory": {"command": "uvx", "args": ["cpersona"]}}));
        for (what, files, wanted) in cases {
            let h = Home::new("desktop-windows");
            for file in &files {
                h.write(file, &entry);
            }
            let p = h.places_on(Platform::Windows);
            let (file, unplaced) = place(&p, "desktop");
            let s = h.status(&p, "desktop");
            assert!(s.present, "{what}");
            match wanted {
                Ok(wanted) => {
                    assert_eq!((file, unplaced), (h.root.join(&wanted), None), "{what}");
                    // An entry in any other of the places is not the app's.
                    assert_eq!(s.other, files.contains(&wanted), "{what}: {s:?}");
                }
                Err(why) => {
                    assert_eq!(unplaced, Some(why), "{what}");
                    assert!(!s.other && !s.unreadable, "{what}: {s:?}");
                }
            }
            // Only a place that is known can be made.
            for file in [real, &copy(PACKAGE), &copy(STORES)] {
                let there = files.iter().any(|f| f == file);
                assert_eq!(h.root.join(file).exists(), there, "{what}: {file}");
            }
        }
    }

    #[test]
    fn a_company_that_gives_the_choice_back_leaves_claude_desktop_its_usual_file() {
        let h = Home::new("company");
        let company = "home/AppData/Local/Claude-3p/claude_desktop_config.json";
        h.write("home/AppData/Local/AnthropicClaude/claude.exe", "");
        let why = |body: &str| {
            h.write(company, body);
            place(&h.places_on(Platform::Windows), "desktop").1
        };
        assert_eq!(why(r#"{"deploymentMode": "1p"}"#), None);
        for body in [
            r#"{"deploymentMode": "3p"}"#,
            r#"{"deploymentMode": null}"#,
            "{}",
            // It cannot be read, so which it is is not known.
            "{",
        ] {
            assert_eq!(why(body), Some(Reason::Unsupported), "{body}");
        }
        // The folder is there on an ordinary computer too.
        fs::remove_file(h.root.join(company)).unwrap();
        assert_eq!(place(&h.places_on(Platform::Windows), "desktop").1, None);

        let h = Home::new("company-linux");
        h.write(DESKTOPS_LINUX_ENTRY, "");
        let p = h.places_on(Platform::Linux);
        let own = h.root.join("home/.config/Claude").join(DESKTOP_SETTINGS);
        assert_eq!(place(&p, "desktop"), (own, None));
        let file = "home/.config/Claude-3p/claude_desktop_config.json";
        h.write(file, "{}");
        assert_eq!(place(&p, "desktop").1, Some(Reason::Unsupported));
    }

    #[test]
    fn a_network_home_leaves_claude_desktops_file_untold() {
        let h = Home::new("network-home");
        h.write(
            "home/AppData/Local/Claude-Data/claude_pzs8sxrjxfjjc/claude_desktop_config.json",
            "{}",
        );
        h.write("home/AppData/Local/Packages/Claude_pzs8sxrjxfjjc/x", "");
        let mut p = h.places_on(Platform::Windows);
        assert_eq!(place(&p, "desktop").1, None);
        for config in [r"\\server\share\Roaming", "//server/share/Roaming"] {
            p.config = config.into();
            assert_eq!(place(&p, "desktop").1, Some(Reason::Unsupported));
        }
    }

    /// On Linux others make packages of Claude Desktop too, and may have it keep its
    /// settings elsewhere.
    #[test]
    fn another_package_of_claude_desktop_on_linux_is_shown_but_not_written() {
        let h = Home::new("other-package");
        h.write(
            "home/.config/Claude/claude_desktop_config.json",
            &mcp(serde_json::json!({"memory": {"command": "uvx", "args": ["cpersona"]}})),
        );
        let p = h.places_on(Platform::Linux);
        assert_eq!(h.status(&p, "desktop"), is("desktop", true, false, true));
        assert_eq!(place(&p, "desktop").1, Some(Reason::Unsupported));
        h.write(DESKTOPS_LINUX_ENTRY, "");
        assert_eq!(place(&p, "desktop").1, None);
    }

    #[test]
    fn of_codexs_copies_the_newest_is_the_one_to_start() {
        let h = Home::new("copies");
        let file = |name: &str| format!("home/AppData/Local/OpenAI/Codex/bin/{name}/codex.exe");
        let day = std::time::Duration::from_secs(86_400);
        for (name, age) in [("a", 3), ("b", 1), ("c", 2)] {
            let path = h.write(&file(name), "");
            let made = SystemTime::now() - day * age;
            let open = fs::File::options().write(true).open(path).unwrap();
            open.set_modified(made).unwrap();
        }
        // One without the program, as while a copy is made.
        fs::create_dir_all(h.root.join("home/AppData/Local/OpenAI/Codex/bin/d")).unwrap();
        let p = h.places_on(Platform::Windows);
        let last = codex(&p).cli.unwrap().last;
        let programs: Vec<_> = last.iter().filter_map(|c| p.program(c)).collect();
        assert_eq!(programs, [h.root.join(file("b"))]);
    }

    /// Debian's own package puts its `grok` in the shared folder, Homebrew links to its, and
    /// npm has others by that name for a folder of the user's.
    #[cfg(unix)]
    #[test]
    fn a_grok_is_grok_builds_only_when_it_leads_there() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        for on in [Platform::Mac, Platform::Linux] {
            for (leads_to, theirs) in [
                (None, false),
                (Some("Cellar/grok/0.9.2/bin/grok"), false),
                (Some("lib/node_modules/@else/grok-cli/dist/index.js"), false),
                (Some("Caskroom/grok-build/2.0.25/agent-host"), true),
                (Some("lib/node_modules/@xai-official/grok/bin/grok"), true),
                (Some("home/.grok/downloads/grok-x"), true),
            ] {
                let h = Home::new("another-grok");
                let command = h.root.join("bin/grok");
                let program = h.write(leads_to.unwrap_or("bin/grok"), "");
                fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
                if leads_to.is_some() {
                    fs::create_dir_all(command.parent().unwrap()).unwrap();
                    symlink(&program, &command).unwrap();
                }
                let p = h.places_on(on);
                let what = format!("{on:?}: {leads_to:?}");
                assert_eq!(p.is_another_grok(&command), !theirs, "{what}");
                assert_eq!(h.status(&p, "grok").present, theirs, "{what}");
                let own = h.root.join("home/.local/bin/grok");
                fs::create_dir_all(own.parent().unwrap()).unwrap();
                symlink(&program, &own).unwrap();
                assert_eq!(p.is_another_grok(&own), !theirs, "{what}");
                // A GROK_HOME that was set later does not move what is installed.
                let p = Places {
                    grok_home: Some(h.root.join("moved")),
                    ..p
                };
                assert_eq!(p.is_another_grok(&own), !theirs, "{what}");
            }
        }
    }

    #[test]
    fn a_folder_of_other_peoples_commands_is_passed_over_by_its_whole_name() {
        let h = Home::new("passed-over");
        for (on, dir, over) in [
            (Platform::Linux, "/snap/bin", true),
            (Platform::Linux, "/var/lib/snapd/snap/bin", true),
            (Platform::Linux, "/usr/bin", false),
            (Platform::Linux, "/opt/mysnap/bin", false),
            (Platform::Linux, "bin", false),
            (Platform::Mac, "/snap/bin", false),
            (Platform::Windows, "/u/Local/Microsoft/WindowsApps", true),
            (Platform::Windows, "/u/local/microsoft/windowsapps", true),
            (Platform::Windows, "/u/Local/Microsoft/WinGet", false),
            (Platform::Windows, "/snap/bin", false),
        ] {
            let passed = h.places_on(on).passes_over(Path::new(dir));
            assert_eq!(passed, over, "{on:?}: {dir}");
        }
    }

    #[test]
    fn on_windows_only_a_project_on_a_drive_is_read() {
        for (path, on) in [
            (r"C:\work", true),
            ("c:/work", true),
            (r"\\?\C:\work", true),
            (r"\\server\share\work", false),
            (r"\\wsl.localhost\Debian\home", false),
            (r"\\?\UNC\server\share", false),
            (r"C:work", false),
            ("/work", false),
            ("", false),
        ] {
            assert_eq!(on_a_drive(path), on, "{path}");
        }
    }

    #[test]
    fn a_setting_is_found_whatever_the_case_of_its_name_on_windows_alone() {
        let entry = Entry {
            name: "cpersona".into(),
            command: None,
            url: None,
            args: Vec::new(),
            env: vec![("Cpersona_Db_Path".into(), "x".into())],
            more: Vec::new(),
            off: false,
        };
        assert_eq!(entry.var_on(Platform::Windows, DB_PATH), Some("x"));
        assert_eq!(entry.var_on(Platform::Linux, DB_PATH), None);
        assert_eq!(entry.var_on(Platform::Mac, DB_PATH), None);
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
        for (on, sign) in [
            (Platform::Mac, "Applications/Claude.app/Contents/Info.plist"),
            (Platform::Linux, DESKTOPS_LINUX_ENTRY),
            (
                Platform::Windows,
                "home/AppData/Local/AnthropicClaude/claude.exe",
            ),
        ] {
            let h = Home::new("no-settings");
            h.write(sign, "");
            let status = h.status(&h.places_on(on), "desktop");
            assert_eq!(status, is("desktop", true, false, false), "{on:?}");
        }
    }

    #[test]
    fn entries_for_other_servers_and_unrelated_keys_are_not_cpersona() {
        let h = Home::new("unrelated");
        h.write_desktops(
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
            r#""memory":{"command":"C:\\Python\\Scripts\\CPersona.EXE"}"#,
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
    fn a_folder_of_the_home_can_be_written_with_the_systems_own_slash() {
        let home = &std::env::temp_dir().join("home");
        let at = |path: PathBuf| Some(path.to_str().unwrap().to_owned());
        let slash = std::path::MAIN_SEPARATOR;
        assert_eq!(absolute("~", home), at(home.clone()));
        assert_eq!(absolute("~/x", home), at(home.join("x")));
        assert_eq!(absolute(&format!("~{slash}x"), home), at(home.join("x")));
        assert_eq!(absolute("~other/x", home), None);
        // On another system this is a name with a character of its own.
        let other = absolute(r"~\x", home).is_some();
        assert_eq!(other, cfg!(windows));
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
        h.write_desktops(&entry(&paths[0]));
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
        h.write_desktops(&mcp(serde_json::json!({ "cpersona": entry(&a) })));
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
