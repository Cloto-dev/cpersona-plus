//! Which AI apps are on this computer, whether each one's MCP settings already
//! start CPersona, and which stores those settings have CPersona open. This only
//! reads: nothing here writes to an app's settings. The settings files hold other
//! servers' environment values and tokens, and their paths hold the user's name,
//! so the answers carry nothing more than they need: a classification per app for
//! the connections screen, and for the process screen the store paths CPersona's
//! own entries name.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value as Json;

use crate::processes::{Noted, same_file};
use crate::service::Record;

/// One AI app, as the connections screen needs to know it.
#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
pub struct AppStatus {
    /// The app, by the screen's id: code, codex, desktop, cursor, agy or grok.
    pub id: &'static str,
    /// The app, its command or its settings are on this computer.
    pub present: bool,
    /// An MCP entry starts CPersona+'s own launcher.
    pub ours: bool,
    /// An MCP entry starts CPersona some other way (uvx, pip, a source checkout,
    /// a remote server), or is named cpersona.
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

    fn codex_dir(&self) -> PathBuf {
        self.codex_home
            .clone()
            .unwrap_or_else(|| self.home.join(".codex"))
    }

    /// A command in the user's own bin folder or in one of the shared ones.
    fn command(&self, name: &str) -> bool {
        self.home.join(".local/bin").join(name).exists()
            || self.bin_dirs.iter().any(|d| d.join(name).exists())
    }

    fn bundle(&self, name: &str) -> bool {
        self.app_dirs.iter().any(|d| d.join(name).exists())
    }

    fn bundle_file(&self, path: &str) -> bool {
        self.app_dirs.iter().any(|d| d.join(path).exists())
    }

    /// A project folder whose files can be read without a permission dialog:
    /// an absolute path with no `..`, outside every protected folder. Names
    /// are compared without case, as macOS's file system does.
    fn readable_project(&self, folder: &Path) -> bool {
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

/// One MCP server entry, reduced to what tells which program it starts and
/// which store it opens. Of its environment only CPersona's store path is kept:
/// other values can be tokens.
struct Entry {
    name: String,
    command: Option<String>,
    args: Vec<String>,
    /// CPERSONA_DB_PATH, when it is text.
    db_path: Option<String>,
}

impl Entry {
    /// `var` gives one of the entry's environment variables, when it is text.
    fn new<'a>(
        name: &str,
        command: Option<&str>,
        args: Vec<String>,
        var: impl Fn(&str) -> Option<&'a str>,
    ) -> Entry {
        Entry {
            name: name.to_owned(),
            command: command.map(str::to_owned),
            args,
            db_path: var("CPERSONA_DB_PATH").map(str::to_owned),
        }
    }
}

/// A settings file as read.
enum Read {
    Absent,
    Unreadable,
    Entries(Vec<Entry>),
}

/// An AI app as found: whether it is here, and each settings file its MCP
/// entries are read from, as read.
struct App {
    id: &'static str,
    present: bool,
    reads: Vec<Read>,
}

impl App {
    /// The entries of the app's own settings file, which holds for every folder; None when
    /// it cannot be read.
    fn own_entries(&self) -> Option<&[Entry]> {
        match self.reads.first() {
            Some(Read::Entries(entries)) => Some(entries),
            Some(Read::Absent) | None => Some(&[]),
            Some(Read::Unreadable) => None,
        }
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
        && Path::new(command) == launcher
    {
        return Some(Kind::Ours);
    }
    if is_cpersona(e) {
        return Some(Kind::Other);
    }
    None
}

/// The forms CPersona's own instructions register it with: the name cpersona,
/// `uvx cpersona` (with or without a version), the `cpersona` command pip puts
/// on PATH, `python -m cpersona` from a source checkout, and the checkout's
/// root `server.py`.
fn is_cpersona(e: &Entry) -> bool {
    if e.name.eq_ignore_ascii_case("cpersona") {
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
    e.db_path
        .as_deref()
        .filter(|path| Path::new(path).is_absolute())
}

fn entries_of_json(servers: Option<&Json>) -> Vec<Entry> {
    let Some(Json::Object(servers)) = servers else {
        return Vec::new();
    };
    servers
        .iter()
        .map(|(name, v)| {
            let env = v.get("env");
            Entry::new(
                name,
                v.get("command").and_then(Json::as_str),
                v.get("args")
                    .and_then(Json::as_array)
                    .map(|a| {
                        a.iter()
                            .filter_map(Json::as_str)
                            .map(str::to_owned)
                            .collect()
                    })
                    .unwrap_or_default(),
                |key| env.and_then(|e| e.get(key)).and_then(Json::as_str),
            )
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

fn parse_json(text: Option<String>) -> Result<Option<Json>, ()> {
    match text {
        None => Ok(None),
        Some(t) if t.trim().is_empty() => Ok(Some(Json::Object(Default::default()))),
        Some(t) => serde_json::from_str(&t).map(Some).map_err(|_| ()),
    }
}

fn read_json(path: &Path) -> Result<Option<Json>, ()> {
    parse_json(text(path)?)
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

/// A project's .mcp.json. One the system does not let this app read counts as
/// absent: the project belongs to the user, not to Claude Code's settings.
fn project_servers(path: &Path) -> Read {
    match fs::read_to_string(path) {
        Ok(t) => servers_of(parse_json(Some(t))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Read::Absent,
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => Read::Absent,
        Err(_) => Read::Unreadable,
    }
}

/// The `[mcp_servers.*]` tables of a TOML settings file (Codex, Grok Build).
fn toml_servers(path: &Path) -> Read {
    let t = match text(path) {
        Ok(None) => return Read::Absent,
        Err(()) => return Read::Unreadable,
        Ok(Some(t)) => t,
    };
    let Ok(table) = t.parse::<toml::Table>() else {
        return Read::Unreadable;
    };
    let Some(toml::Value::Table(servers)) = table.get("mcp_servers") else {
        return Read::Entries(Vec::new());
    };
    Read::Entries(
        servers
            .iter()
            .map(|(name, v)| {
                let env = v.get("env");
                Entry::new(
                    name,
                    v.get("command").and_then(toml::Value::as_str),
                    v.get("args")
                        .and_then(toml::Value::as_array)
                        .map(|a| {
                            a.iter()
                                .filter_map(toml::Value::as_str)
                                .map(str::to_owned)
                                .collect()
                        })
                        .unwrap_or_default(),
                    |key| env.and_then(|e| e.get(key)).and_then(toml::Value::as_str),
                )
            })
            .collect(),
    )
}

/// Claude Code keeps entries in three scopes: user (the top-level
/// `mcpServers` of ~/.claude.json), local (`projects.<folder>.mcpServers` in
/// the same file) and project (`<folder>/.mcp.json`). A local or project entry
/// takes precedence over the user entry in its folder, so all three are read,
/// except a project's .mcp.json in a protected folder: reading it would make
/// macOS ask the user for access. A project file that the system refuses to
/// read is skipped too, as it says nothing about ~/.claude.json.
fn claude_code(p: &Places) -> App {
    let file = p.home.join(".claude.json");
    let present =
        file.exists() || p.command("claude") || p.home.join(".claude/local/claude").exists();
    let mut reads = Vec::new();
    match read_json(&file) {
        Ok(None) => {}
        Err(()) => reads.push(Read::Unreadable),
        Ok(Some(v)) => {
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
        reads,
    }
}

fn codex(p: &Places) -> App {
    let dir = p.codex_dir();
    let present = dir.exists()
        || p.command("codex")
        || p.bundle_file("ChatGPT.app/Contents/Resources/codex-cli");
    App {
        id: "codex",
        present,
        reads: vec![toml_servers(&dir.join("config.toml"))],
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
    }
}

/// The editor, its command line tool (`cursor-agent`, which reads the same
/// settings) or its settings folder.
fn cursor(p: &Places) -> App {
    let dir = p.home.join(".cursor");
    let present =
        p.bundle("Cursor.app") || p.command("cursor") || p.command("cursor-agent") || dir.exists();
    App {
        id: "cursor",
        present,
        reads: vec![json_servers(&dir.join("mcp.json"))],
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
    }
}

fn grok(p: &Places) -> App {
    let dir = p.home.join(".grok");
    let file = dir.join("config.toml");
    App {
        id: "grok",
        present: file.exists() || dir.join("bin/grok").exists() || p.command("grok"),
        reads: vec![toml_servers(&file)],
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

/// Every AI app the screen lists, in the screen's order.
pub fn status(p: &Places) -> Vec<AppStatus> {
    let launcher = p.launcher.as_deref();
    apps(p).iter().map(|app| app.status(launcher)).collect()
}

/// The stores the AI apps' MCP settings have CPersona open on this computer, each
/// path once as written, in the order found: the apps in the screen's order,
/// Claude Code's user scope before each folder's local and project scopes, and
/// within a file the entries and Claude Code's folders in their names' order, not
/// the file's, as a settings file is read without its order. Only
/// these paths leave here. A settings file that is absent or cannot be read names
/// no store.
pub fn configured_stores(p: &Places) -> Vec<String> {
    let launcher = p.launcher.as_deref();
    let mut stores: Vec<String> = Vec::new();
    for app in apps(p) {
        for read in &app.reads {
            let Read::Entries(entries) = read else {
                continue;
            };
            for path in entries.iter().filter_map(|e| store_of(e, launcher)) {
                if !stores.iter().any(|s| s == path) {
                    stores.push(path.to_owned());
                }
            }
        }
    }
    stores
}

/// Whether the last service of the store at `path` had settings of the store besides its
/// path, as CPersona noted them; None when it noted none.
fn noted_settings(noted: &[Noted], path: &str) -> Option<bool> {
    let mut rows = noted.iter().filter(|n| same_file(&n.path, path));
    rows.find_map(|n| n.configured)
}

/// A store an AI app opens whatever folder it runs in.
struct Used {
    /// As the app's settings spell it.
    path: String,
    /// CPersona+'s own entry names it.
    ours: bool,
}

/// The stores the AI apps' own settings name, in the order the screen lists the apps. One
/// that only a folder's settings name is left out: it is for the work in that folder, and
/// can be left from a trial.
fn stores_in_use(places: &Places) -> Vec<Used> {
    let launcher = places.launcher.as_deref();
    let mut stores = Vec::new();
    for app in apps(places) {
        for e in app.own_entries().into_iter().flatten() {
            stores.extend(store_of(e, launcher).map(|path| Used {
                path: path.to_owned(),
                ours: classify(e, launcher) == Some(Kind::Ours),
            }));
        }
    }
    stores
}

/// The store a new entry names. The launcher opens `data/cpersona.db` in whatever folder
/// an AI app starts it in when it is told none, so an entry always names one.
///
/// It is a store in use where there is one, so that the AI apps share one memory. The
/// first of these that there is:
///
/// 1. One the AI apps open (`used`): the one whose service runs, else the last used of
///    them, else the first listed. Its file is there, or CPersona+'s own entry names it:
///    that one is only waiting for its first use.
/// 2. The first whose service runs (`running`), the one this app's screens show.
/// 3. The first the AI apps' settings name though its file is not there. It can be long
///    gone, so it comes after those that surely are in use.
/// 4. The last used that CPersona noted (`noted`), which a user who removed every
///    connection had, if its file is there and it is known to have been used with nothing
///    but its path. A program not read here may still open one used with more, and would be
///    refused once an entry without those settings came first.
/// 5. One of CPersona+'s own (`own_store`).
fn store_to_name(running: &[&str], used: &[Used], noted: &[Noted], home: &Path) -> String {
    let there = |path: &str| Path::new(path).is_absolute() && Path::new(path).is_file();
    let (open, not_there): (Vec<_>, Vec<_>) = used.iter().partition(|u| u.ours || there(&u.path));
    let last_used = || noted.iter().map(|n| n.path.as_str());
    running
        .iter()
        .copied()
        .chain(last_used())
        .find_map(|path| open.iter().find(|u| same_file(&u.path, path)))
        .or(open.first())
        .map(|u| u.path.as_str())
        .or(running.first().copied())
        .or(not_there.first().map(|u| u.path.as_str()))
        .or_else(|| {
            last_used().find(|path| there(path) && noted_settings(noted, path) == Some(false))
        })
        .map_or_else(|| own_store(noted, home), str::to_owned)
}

/// CPersona+'s own store, in CPersona's folder: `memory.db`, or the next name when that
/// one is noted with settings an entry does not carry.
fn own_store(noted: &[Noted], home: &Path) -> String {
    let folder = home.join(".cpersona");
    let names = (2..).map(|n| format!("memory-{n}.db"));
    std::iter::once("memory.db".to_owned())
        .chain(names)
        .map(|name| folder.join(name).to_string_lossy().into_owned())
        .find(|path| noted_settings(noted, path) != Some(true))
        .expect("the names do not end")
}

/// The store the app's connections use, by [`store_to_name`]. `running` has the service
/// the memory screens read from first.
pub fn store_in_use(places: &Places, running: &[Record], noted: &[Noted]) -> String {
    let running: Vec<_> = running.iter().filter_map(Record::store).collect();
    store_to_name(&running, &stores_in_use(places), noted, &places.home)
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

    #[test]
    fn the_store_in_use_is_the_ai_apps_then_the_screens_then_the_last_one_used_as_the_app_would() {
        let h = Home::new("store-in-use");
        let mut places = h.places();
        places.launcher = Some(h.root.join("app/bin/cpersona"));
        let db = |name: &str| h.write(name, "").to_string_lossy().into_owned();
        let (a, b, c) = (db("a.db"), db("b.db"), db("c.db"));
        let gone = h.root.join("gone.db").to_string_lossy().into_owned();
        // Each store in an app of its own, in the screen's order.
        let connect = |stores: &[&String]| {
            let files = [
                "home/.cursor/mcp.json",
                "home/.gemini/config/mcp_config.json",
            ];
            for (i, file) in files.iter().enumerate() {
                let entry = |s: &&String| serde_json::json!({ "cpersona": {"command": "uvx", "args": ["cpersona"], "env": env(s)} });
                h.write(
                    file,
                    &mcp(stores.get(i).map_or(serde_json::json!({}), entry)),
                );
            }
        };
        let runs = |store: &String| -> Record {
            let record = serde_json::json!({"store": store, "port": 1, "token": "t", "proof": 1});
            serde_json::from_value(record).unwrap()
        };
        let note = |path: &String, configured| Noted {
            path: path.clone(),
            last_used: None,
            configured,
        };
        let plain = |path: &String| note(path, Some(false));
        let found = |running: &[Record], noted: &[Noted]| store_in_use(&places, running, noted);

        // Of the stores the apps open, the one whose service runs, though the screens read
        // one that none of them opens; else the last used of them.
        connect(&[&a, &b]);
        assert_eq!(found(&[runs(&c), runs(&b)], &[plain(&a)]), b);
        assert_eq!(found(&[runs(&c)], &[plain(&c), plain(&b), plain(&a)]), b);
        assert_eq!(found(&[runs(&c)], &[]), a);
        // One that is gone comes after the one the screens read.
        connect(&[&gone]);
        assert_eq!(found(&[runs(&c)], &[]), c);
        assert_eq!(found(&[], &[plain(&a)]), gone);
        // The app's own entry names one that only waits for its first use.
        let entry =
            serde_json::json!({ "cpersona": {"command": places.launcher, "env": env(&gone)} });
        h.write("home/.cursor/mcp.json", &mcp(entry));
        assert_eq!(found(&[runs(&c)], &[plain(&c)]), gone);
        // They open none.
        connect(&[]);
        assert_eq!(found(&[runs(&c), runs(&b)], &[plain(&a)]), c);
        // None runs either: the last one used as the app would use it, and still there.
        let last = [
            plain(&gone),
            note(&c, Some(true)),
            note(&b, None),
            plain(&a),
        ];
        assert_eq!(found(&[], &last), a);
        // Else one of its own.
        let own = |name: &str| {
            h.root
                .join("home/.cpersona")
                .join(name)
                .to_string_lossy()
                .into_owned()
        };
        assert_eq!(found(&[], &last[..3]), own("memory.db"));
        let other = note(&own("memory.db"), Some(true));
        assert_eq!(found(&[], &[other]), own("memory-2.db"));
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
                    text.matches(concat!("store_to_", "name(running: &"))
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
