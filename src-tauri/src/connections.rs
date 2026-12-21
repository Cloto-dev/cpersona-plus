//! Which AI apps are on this computer, and whether each one's MCP settings
//! already start CPersona. This only reads: nothing here writes to an app's
//! settings. The answer is a classification per app and nothing more, because the
//! settings files hold other servers' environment values and tokens, and their
//! paths hold the user's name; none of that is passed to the screens.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value as Json;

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

/// One MCP server entry, reduced to what tells which program it starts.
struct Entry {
    name: String,
    command: Option<String>,
    args: Vec<String>,
}

/// A settings file as read.
enum Read {
    Absent,
    Unreadable,
    Entries(Vec<Entry>),
}

/// What a set of reads found.
#[derive(Default)]
struct Found {
    ours: bool,
    other: bool,
    unreadable: bool,
}

impl Found {
    fn add(&mut self, read: Read, launcher: Option<&Path>) {
        match read {
            Read::Absent => {}
            Read::Unreadable => self.unreadable = true,
            Read::Entries(entries) => {
                for e in &entries {
                    match classify(e, launcher) {
                        Some(Kind::Ours) => self.ours = true,
                        Some(Kind::Other) => self.other = true,
                        None => {}
                    }
                }
            }
        }
    }

    fn into_status(self, id: &'static str, present: bool) -> AppStatus {
        AppStatus {
            id,
            present,
            ours: self.ours,
            other: self.other,
            unreadable: self.unreadable,
        }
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

/// The file name of a command, without a Windows extension.
fn is_cpersona_command(command: &str) -> bool {
    let name = command.rsplit(['/', '\\']).next().unwrap_or(command);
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

fn entries_of_json(servers: Option<&Json>) -> Vec<Entry> {
    let Some(Json::Object(servers)) = servers else {
        return Vec::new();
    };
    servers
        .iter()
        .map(|(name, v)| Entry {
            name: name.clone(),
            command: v.get("command").and_then(Json::as_str).map(str::to_owned),
            args: v
                .get("args")
                .and_then(Json::as_array)
                .map(|a| {
                    a.iter()
                        .filter_map(Json::as_str)
                        .map(str::to_owned)
                        .collect()
                })
                .unwrap_or_default(),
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
            .map(|(name, v)| Entry {
                name: name.clone(),
                command: v
                    .get("command")
                    .and_then(toml::Value::as_str)
                    .map(str::to_owned),
                args: v
                    .get("args")
                    .and_then(toml::Value::as_array)
                    .map(|a| {
                        a.iter()
                            .filter_map(toml::Value::as_str)
                            .map(str::to_owned)
                            .collect()
                    })
                    .unwrap_or_default(),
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
fn claude_code(p: &Places) -> AppStatus {
    let file = p.home.join(".claude.json");
    let mut found = Found::default();
    let present =
        file.exists() || p.command("claude") || p.home.join(".claude/local/claude").exists();
    match read_json(&file) {
        Ok(None) => {}
        Err(()) => found.unreadable = true,
        Ok(Some(v)) => {
            let launcher = p.launcher.as_deref();
            found.add(
                Read::Entries(entries_of_json(v.get("mcpServers"))),
                launcher,
            );
            if let Some(Json::Object(projects)) = v.get("projects") {
                for (folder, project) in projects {
                    found.add(
                        Read::Entries(entries_of_json(project.get("mcpServers"))),
                        launcher,
                    );
                    let folder = Path::new(folder);
                    if p.readable_project(folder) {
                        found.add(project_servers(&folder.join(".mcp.json")), launcher);
                    }
                }
            }
        }
    }
    found.into_status("code", present)
}

fn codex(p: &Places) -> AppStatus {
    let dir = p.codex_dir();
    let present = dir.exists()
        || p.command("codex")
        || p.bundle_file("ChatGPT.app/Contents/Resources/codex-cli");
    let mut found = Found::default();
    found.add(
        toml_servers(&dir.join("config.toml")),
        p.launcher.as_deref(),
    );
    found.into_status("codex", present)
}

fn claude_desktop(p: &Places) -> AppStatus {
    let file = p
        .home
        .join("Library/Application Support/Claude/claude_desktop_config.json");
    let present = p.bundle("Claude.app") || file.exists();
    let mut found = Found::default();
    found.add(json_servers(&file), p.launcher.as_deref());
    found.into_status("desktop", present)
}

/// The editor, its command line tool (`cursor-agent`, which reads the same
/// settings) or its settings folder.
fn cursor(p: &Places) -> AppStatus {
    let dir = p.home.join(".cursor");
    let present =
        p.bundle("Cursor.app") || p.command("cursor") || p.command("cursor-agent") || dir.exists();
    let mut found = Found::default();
    found.add(json_servers(&dir.join("mcp.json")), p.launcher.as_deref());
    found.into_status("cursor", present)
}

/// ~/.gemini is shared with other tools, so only Antigravity's own settings
/// file, command or bundle tell that it is here.
fn antigravity(p: &Places) -> AppStatus {
    let file = p.home.join(".gemini/config/mcp_config.json");
    let present = p.bundle("Antigravity.app") || p.command("agy") || file.exists();
    let mut found = Found::default();
    found.add(json_servers(&file), p.launcher.as_deref());
    found.into_status("agy", present)
}

fn grok(p: &Places) -> AppStatus {
    let dir = p.home.join(".grok");
    let file = dir.join("config.toml");
    let present = file.exists() || dir.join("bin/grok").exists() || p.command("grok");
    let mut found = Found::default();
    found.add(toml_servers(&file), p.launcher.as_deref());
    found.into_status("grok", present)
}

/// Every AI app the screen lists, in the screen's order.
pub fn status(p: &Places) -> Vec<AppStatus> {
    vec![
        claude_code(p),
        codex(p),
        claude_desktop(p),
        cursor(p),
        antigravity(p),
        grok(p),
    ]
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
}
