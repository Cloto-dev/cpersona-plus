//! Changes of settings files under a temporary home, with a stand-in for each AI
//! app's command that takes only the arguments the real one was seen to take, and
//! writes what it wrote.

mod switch;

use std::cell::{Cell, RefCell};

mod plugins;

use super::*;
use crate::provision::Output;

/// The CPersona version the launcher starts.
const OURS: &str = "2.7.0b1";
const ALL: [&str; 6] = ["code", "codex", "desktop", "cursor", "agy", "grok"];
const WITH_COMMAND: [&str; 4] = ["code", "codex", "agy", "grok"];

/// How the stand-in commands behave.
#[derive(Clone, Copy, PartialEq)]
enum Behaves {
    Works,
    /// It says it failed and writes nothing.
    Fails,
    /// It says it worked and writes nothing.
    Lies,
    /// It does its work and says it failed.
    WorksAndFails,
    /// It writes another store path than it was given.
    Mangles,
    /// It does its work, and no copy can be made after it.
    LeavesNoRoom,
}

struct Fake {
    behaves: Cell<Behaves>,
    /// What the login shell prints.
    shell_says: RefCell<String>,
    /// Servers another program writes to a settings file while the shell starts.
    while_shell_starts: RefCell<Option<(PathBuf, Json)>>,
    /// The commands about plugins that fail and write nothing, by how they begin.
    refuses: RefCell<Vec<&'static str>>,
    /// The version of another install, as its Python says it.
    their_version: RefCell<String>,
    calls: RefCell<Vec<Call>>,
}

fn words(call: &Call) -> Vec<&str> {
    call.args.iter().map(|a| a.to_str().unwrap()).collect()
}

fn var<'c>(call: &'c Call, name: &str) -> Option<&'c OsStr> {
    let mut env = call.env.iter();
    env.find(|(n, _)| n == name).map(|(_, v)| v.as_os_str())
}

/// The settings file the real command edits, by the environment it was given.
fn settings_file(call: &Call, tool: &str) -> PathBuf {
    let home = PathBuf::from(var(call, "HOME").expect("a home"));
    match tool {
        "claude" => home.join(".claude.json"),
        "codex" => {
            let moved = var(call, "CODEX_HOME").map(PathBuf::from);
            moved.unwrap_or(home.join(".codex")).join("config.toml")
        }
        "agy" => home.join(".gemini/config/mcp_config.json"),
        "grok" => home.join(".grok/config.toml"),
        other => panic!("no such command: {other}"),
    }
}

/// Edits the servers of a settings file, JSON or TOML, as JSON.
fn with_servers(file: &Path, change: impl FnOnce(&mut serde_json::Map<String, Json>)) {
    let text = fs::read_to_string(file).unwrap_or_default();
    let toml = file.extension().is_some_and(|x| x == "toml");
    let key = if toml { "mcp_servers" } else { "mcpServers" };
    let mut all: Json = match toml {
        true => toml::from_str(&text).unwrap(),
        false if text.is_empty() => serde_json::json!({}),
        false => serde_json::from_str(&text).unwrap(),
    };
    let servers = &mut all[key];
    if servers.is_null() {
        *servers = serde_json::json!({});
    }
    change(servers.as_object_mut().unwrap());
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    let text = match toml {
        true => toml::to_string(&all).unwrap(),
        false => serde_json::to_string_pretty(&all).unwrap(),
    };
    fs::write(file, text).unwrap();
}

impl System for Fake {
    fn run(
        &self,
        call: &Call,
        _line: &mut dyn FnMut(&str),
        _tick: &mut dyn FnMut(),
    ) -> io::Result<Output> {
        self.calls.borrow_mut().push(call.clone());
        let answer = |success: bool, stdout: &str| {
            Ok(Output {
                success,
                stdout: stdout.as_bytes().to_vec(),
                stderr: String::new(),
            })
        };
        let tool = call.program.file_name().unwrap().to_str().unwrap();
        if tool == "shell" {
            if let Some((file, theirs)) = self.while_shell_starts.take() {
                with_servers(&file, |all| all.extend(theirs.as_object().unwrap().clone()));
            }
            return answer(true, &self.shell_says.borrow());
        }
        if words(call).contains(&"-c") {
            let version = self.their_version.borrow();
            let works = self.behaves.get() != Behaves::Fails && !version.is_empty();
            return answer(works, &format!("{version}\n"));
        }
        match self.behaves.get() {
            Behaves::Fails => return answer(false, ""),
            Behaves::Lies => return answer(true, ""),
            _ => {}
        }
        let said = words(call);
        if said[0] == "plugin" {
            let refused = self.refuses.borrow();
            let refused = refused.iter().any(|r| said.join(" ").starts_with(r));
            return answer(!refused && plugins::obey(call, tool, &said).is_some(), "");
        }
        // The forms each real command took: another order fails, or means another thing.
        let (name, added) = match (tool, said.as_slice()) {
            (
                "claude",
                [
                    "mcp",
                    "add",
                    "--scope",
                    "user",
                    name,
                    "-e",
                    set,
                    "--",
                    program,
                ],
            )
            | ("codex", ["mcp", "add", name, "--env", set, "--", program])
            | ("agy", ["mcp", "add", "--env", set, name, program])
            | (
                "grok",
                [
                    "mcp",
                    "add",
                    "--scope",
                    "user",
                    "--env",
                    set,
                    name,
                    "--",
                    program,
                ],
            ) => (*name, Some((*set, *program))),
            ("claude" | "grok", ["mcp", "remove", "--scope", "user", name])
            | ("codex" | "agy", ["mcp", "remove", name]) => (*name, None),
            _ => return answer(false, "usage"),
        };
        with_servers(&settings_file(call, tool), |servers| match added {
            Some((set, program)) => {
                let (key, value) = set.split_once('=').unwrap();
                let value = match self.behaves.get() {
                    Behaves::Mangles => "/elsewhere.db",
                    _ => value,
                };
                let entry = serde_json::json!({"command": program, "env": {key: value}});
                servers.insert(name.to_owned(), entry);
            }
            None => {
                servers.remove(name);
            }
        });
        if self.behaves.get() == Behaves::LeavesNoRoom {
            let copies = Path::new(var(call, "HOME").unwrap()).with_file_name("copies");
            fs::remove_dir_all(&copies).unwrap();
            fs::write(&copies, "a file where the folder should be").unwrap();
        }
        answer(self.behaves.get() != Behaves::WorksAndFails, "")
    }

    fn in_use(&self, _dir: &Path) -> bool {
        panic!("not asked");
    }
}

/// A temporary home where every AI app is installed, with no settings yet.
struct Desk {
    root: PathBuf,
    fake: Fake,
    places: Places,
    store: String,
    /// The store the user chose.
    chosen: Option<Chosen>,
    running: Vec<Record>,
    noted: Vec<Noted>,
    set_up: bool,
    confirmed: bool,
    /// The package of the CPersona that is set up.
    package: Option<PathBuf>,
    env: Vec<(OsString, OsString)>,
}

impl Desk {
    fn new(name: &str) -> Desk {
        let root = std::env::temp_dir().join(format!("cpp-connect-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let home = root.join("home");
        fs::create_dir_all(&home).unwrap();
        let desk = Desk {
            places: Places {
                launcher: Some(home.join("Library/Application Support/app/bin/cpersona")),
                home,
                app_dirs: vec![root.join("Applications")],
                bin_dirs: vec![root.join("bin")],
                codex_home: None,
                protected: Vec::new(),
            },
            store: root.join("a, b=c \"d\"/memory.db").to_str().unwrap().into(),
            fake: Fake {
                behaves: Cell::new(Behaves::Works),
                shell_says: RefCell::new(String::new()),
                while_shell_starts: RefCell::new(None),
                refuses: RefCell::new(Vec::new()),
                their_version: RefCell::new(String::new()),
                calls: RefCell::new(Vec::new()),
            },
            chosen: None,
            running: Vec::new(),
            noted: Vec::new(),
            set_up: true,
            confirmed: true,
            package: None,
            env: Vec::new(),
            root,
        };
        for tool in ["claude", "codex", "agy", "grok"] {
            desk.program(&format!("bin/{tool}"));
        }
        fs::create_dir_all(desk.root.join("Applications/Claude.app")).unwrap();
        fs::create_dir_all(desk.root.join("Applications/Cursor.app")).unwrap();
        desk
    }

    /// Puts a program that can be started at `rel`.
    fn program(&self, rel: &str) -> PathBuf {
        let path = self.write(rel, "");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        }
        path
    }

    fn write(&self, rel: &str, body: &str) -> PathBuf {
        let path = self.root.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, body).unwrap();
        path
    }

    /// Puts the launcher where it is, and a link to it in the folder `rel`.
    #[cfg(unix)]
    fn link_to_launcher(&self, rel: &str) -> PathBuf {
        let launcher = self.places.launcher.as_ref().unwrap();
        let launcher = self.program(launcher.strip_prefix(&self.root).unwrap().to_str().unwrap());
        fs::write(&launcher, "#!/bin/sh\n").unwrap();
        let link = self.root.join(rel).join("cpersona");
        fs::create_dir_all(link.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(launcher, &link).unwrap();
        link
    }

    fn copies(&self) -> PathBuf {
        self.root.join("copies")
    }

    fn marketplace(&self) -> PathBuf {
        self.root.join("marketplace")
    }

    fn with<T>(&self, work: impl FnOnce(&Connector) -> T) -> T {
        work(&Connector {
            sys: &self.fake,
            places: &self.places,
            set_up: self.set_up,
            version: OURS,
            confirmed: self.confirmed,
            store: &self.store,
            chosen: self.chosen.is_some(),
            running: &self.running,
            noted: &self.noted,
            copies: &self.copies(),
            marketplace: &self.marketplace(),
            package: self.package.as_ref().map(|dir| (dir.as_path(), "2.7.0")),
            shell: Some(Path::new("/some/shell")),
            env: &self.env,
        })
    }

    fn connect(&self, id: &str) -> Result<Row, Reason> {
        let entry = |c: &Connector| c.connect_entry(id, &c.command(id));
        self.with(entry).map_err(|f| f.reason)
    }

    fn disconnect(&self, id: &str) -> Result<Row, Reason> {
        let entry = |c: &Connector| c.disconnect_entry(id, &c.command(id));
        self.with(entry).map_err(|f| f.reason)
    }

    fn row(&self, id: &str) -> Row {
        let rows = self.with(|c| c.rows());
        rows.into_iter().find(|r| r.app.id == id).unwrap()
    }

    fn file(&self, id: &str) -> PathBuf {
        self.places.home.join(match id {
            "code" => ".claude.json",
            "codex" => ".codex/config.toml",
            "desktop" => "Library/Application Support/Claude/claude_desktop_config.json",
            "cursor" => ".cursor/mcp.json",
            "agy" => ".gemini/config/mcp_config.json",
            _ => ".grok/config.toml",
        })
    }

    /// Writes an app's settings with these servers, and one that is not CPersona.
    fn settings(&self, id: &str, servers: Json) {
        with_servers(&self.file(id), |all| {
            all.insert("files".into(), serde_json::json!({"command": "npx"}));
            all.extend(servers.as_object().unwrap().clone());
        });
    }

    /// The servers of an app's settings, by name.
    fn servers(&self, id: &str) -> serde_json::Map<String, Json> {
        let mut found = serde_json::Map::new();
        with_servers(&self.file(id), |all| found = all.clone());
        found
    }

    /// The commands run, without the login shell.
    fn commands(&self) -> Vec<Call> {
        let calls = self.fake.calls.borrow();
        let mut kept = calls.clone();
        kept.retain(|c| c.program != Path::new("/some/shell"));
        kept
    }

    /// The copies kept, by name in order, with what they hold.
    fn kept(&self) -> Vec<(String, Vec<u8>)> {
        let Ok(files) = fs::read_dir(self.copies()) else {
            return Vec::new();
        };
        let mut kept: Vec<_> = files
            .flatten()
            .map(|e| {
                let name = e.file_name().into_string().unwrap();
                (name, fs::read(e.path()).unwrap())
            })
            .collect();
        kept.sort();
        kept
    }

    fn launcher(&self) -> &str {
        self.places.launcher.as_ref().unwrap().to_str().unwrap()
    }

    /// The store a new entry names, from what this home holds and what runs.
    fn store_to_name(&self) -> String {
        let chosen = self.chosen.as_ref();
        store_in_use(&self.places, &self.running, &self.noted, chosen)
    }

    /// The stores the setup has the user choose between.
    fn offered(&self) -> Offered {
        let chosen = self.chosen.as_ref();
        stores_to_offer(&self.places, &self.running, &self.noted, chosen)
    }

    /// An entry that starts the launcher.
    fn ours(&self) -> Json {
        serde_json::json!({"command": self.launcher(), "env": {DB_PATH: self.store}})
    }
}

impl Drop for Desk {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

/// CPersona as its instructions have a user register it.
fn uvx(env: Json) -> Json {
    serde_json::json!({"command": "uvx", "args": ["cpersona"], "env": env})
}

#[test]
fn connecting_adds_one_entry_with_the_launcher_and_the_store_and_disconnecting_removes_it() {
    for id in ALL {
        let d = Desk::new(&format!("round-{id}"));
        d.settings(id, serde_json::json!({}));
        let before = fs::read(d.file(id)).unwrap();
        assert_eq!(d.row(id).blocked, None, "{id}");

        let row = d.connect(id).unwrap();
        assert!(row.app.ours && !row.app.other, "{id}: {row:?}");
        assert_eq!(row, d.row(id));
        let servers = d.servers(id);
        let names: Vec<&str> = servers.keys().map(String::as_str).collect();
        assert_eq!(names, ["cpersona", "files"], "{id}");
        assert_eq!(servers["cpersona"]["command"], d.launcher(), "{id}");
        assert_eq!(
            servers["cpersona"]["env"],
            serde_json::json!({DB_PATH: d.store})
        );
        assert_eq!(servers["files"], serde_json::json!({"command": "npx"}));
        // What the file held before is kept.
        let kept = d.kept();
        assert_eq!(kept.len(), 1, "{id}");
        assert_eq!(kept[0].1, before, "{id}");
        assert!(kept[0].0.starts_with(&format!("{id}-")), "{}", kept[0].0);

        let connected = fs::read(d.file(id)).unwrap();
        let row = d.disconnect(id).unwrap();
        assert!(row.app.present && !row.app.ours, "{id}: {row:?}");
        assert_eq!(row.blocked, None, "{id}: it may be connected again");
        let names: Vec<String> = d.servers(id).keys().cloned().collect();
        assert_eq!(names, ["files"], "{id}");
        assert!(
            d.kept().iter().any(|(_, bytes)| *bytes == connected),
            "{id}"
        );
        assert_eq!(
            d.commands().len(),
            if WITH_COMMAND.contains(&id) { 2 } else { 0 },
            "{id}"
        );
    }
}

#[test]
fn an_entry_carries_the_settings_the_app_gives_a_store_and_each_of_them() {
    // The same ones a service the setup starts is given.
    for id in ALL {
        let d = Desk::new(&format!("carries-{id}"));
        d.connect(id).unwrap();
        let env = d.servers(id)[NAME]["env"].clone();
        let given = settings(&d.store).into_iter();
        let given = given.map(|(name, value)| (name.to_owned(), value.into()));
        assert_eq!(env, Json::Object(given.collect()), "{id}");
    }
    let two = || vec![("ONE", "1".to_owned()), ("TWO", "2".to_owned())];
    let launcher = Path::new("/bin/cpersona");
    for id in WITH_COMMAND {
        let said = adding(id, &two(), launcher);
        let flag = if id == "code" { "-e" } else { "--env" };
        let whole = [flag, "ONE=1", flag, "TWO=2"].map(OsString::from);
        assert!(said.windows(4).any(|w| w == whole), "{id}: {said:?}");
    }
    let Ok(node) = entry(launcher, two()) else {
        panic!("no entry was made")
    };
    let entry = serde_json::to_value(node).unwrap();
    assert_eq!(entry["env"], serde_json::json!({"ONE": "1", "TWO": "2"}));
}

#[test]
fn connecting_works_from_no_settings_file_and_from_an_empty_one() {
    for id in ALL {
        let d = Desk::new(&format!("fresh-{id}"));
        assert!(!d.file(id).exists());
        assert!(d.connect(id).unwrap().app.ours, "{id}");
        assert!(d.kept().is_empty(), "{id}: there was nothing to copy");

        let d = Desk::new(&format!("empty-{id}"));
        fs::create_dir_all(d.file(id).parent().unwrap()).unwrap();
        fs::write(d.file(id), "").unwrap();
        assert!(d.connect(id).unwrap().app.ours, "{id}");
        assert_eq!(d.kept().len(), 1, "{id}");
    }
}

#[test]
fn a_second_connect_or_disconnect_changes_nothing() {
    for id in ALL {
        let d = Desk::new(&format!("again-{id}"));
        d.settings(id, serde_json::json!({}));
        d.connect(id).unwrap();
        let now = || {
            let file = fs::read(d.file(id)).unwrap();
            (file, d.kept().len(), d.commands().len())
        };
        let connected = now();
        assert!(d.connect(id).unwrap().app.ours);
        assert_eq!(now(), connected, "{id}");
        d.disconnect(id).unwrap();
        let disconnected = now();
        assert_ne!(disconnected, connected, "{id}");
        assert!(d.disconnect(id).is_ok());
        assert_eq!(now(), disconnected, "{id}");
    }
}

/// Every way connecting is refused, and that the refusal is what the row said and
/// touches nothing.
fn refused(d: &Desk, id: &str, reason: Reason) {
    let before = fs::read(d.file(id)).ok();
    assert_eq!(d.row(id).blocked, Some(reason), "{id}");
    assert_eq!(d.connect(id), Err(reason), "{id}");
    assert_eq!(fs::read(d.file(id)).ok(), before, "{id}");
    assert!(d.kept().is_empty(), "{id}");
    assert!(d.commands().is_empty(), "{id}");
}

#[test]
fn another_install_under_any_name_blocks_connecting() {
    for id in ALL {
        for (name, entry) in [
            (NAME, uvx(serde_json::json!({}))),
            ("memory", uvx(serde_json::json!({}))),
            (NAME, serde_json::json!({"command": "some-other-program"})),
        ] {
            let d = Desk::new(&format!("other-{id}"));
            d.settings(id, serde_json::json!({name: entry}));
            refused(&d, id, Reason::OtherInstall);
        }
    }
}

#[test]
fn another_install_in_one_folder_of_claude_code_blocks_connecting() {
    let d = Desk::new("scopes");
    let folder = d.root.join("work");
    let local = |servers: Json| {
        serde_json::json!({"projects": {folder.to_str().unwrap(): {"mcpServers": servers}}})
            .to_string()
    };
    d.write(
        "home/.claude.json",
        &local(serde_json::json!({"m": uvx(serde_json::json!({}))})),
    );
    refused(&d, "code", Reason::OtherInstall);

    d.write("home/.claude.json", &local(serde_json::json!({})));
    assert_eq!(d.row("code").blocked, None);
    d.write(
        "work/.mcp.json",
        r#"{"mcpServers": {"m": {"command": "cpersona"}}}"#,
    );
    refused(&d, "code", Reason::OtherInstall);
}

#[test]
fn grok_build_is_blocked_by_the_servers_it_takes_from_claude_code_and_cursor() {
    for (from, blocks) in [
        ("code", true),
        ("cursor", true),
        ("desktop", false),
        ("codex", false),
    ] {
        let d = Desk::new(&format!("borrowed-{from}"));
        d.settings(
            from,
            serde_json::json!({"memory": uvx(serde_json::json!({}))}),
        );
        if blocks {
            refused(&d, "grok", Reason::OtherInstall);
        } else {
            assert_eq!(d.row("grok").blocked, None, "{from}");
        }
        // It holds for Grok Build alone.
        assert_eq!(d.row("agy").blocked, None, "{from}");
    }
    // CPersona+'s own entry there has the same name, so Grok Build has one server.
    let d = Desk::new("borrowed-ours");
    d.connect("code").unwrap();
    assert_eq!(d.row("grok").blocked, None);
    assert!(d.connect("grok").unwrap().app.ours);
}

#[test]
fn grok_builds_row_names_the_app_whose_settings_give_it_cpersona() {
    let through = |d: &Desk| -> Vec<Option<&str>> { ALL.map(|id| d.row(id).through).to_vec() };
    let d = Desk::new("through");
    for id in ["codex", "desktop", "agy", "grok"] {
        d.connect(id).unwrap();
    }
    assert_eq!(through(&d), [None; 6]);
    d.connect("cursor").unwrap();
    let grok_alone = |id| [None, None, None, None, None, Some(id)];
    assert_eq!(through(&d), grok_alone("cursor"));
    // Grok Build takes Claude Code's before Cursor's.
    d.connect("code").unwrap();
    assert_eq!(through(&d), grok_alone("code"));
    // Without its own entry it is still told.
    let row = d.disconnect("grok").unwrap();
    assert!(!row.app.ours);
    assert_eq!(row.through, Some("code"));
    d.disconnect("code").unwrap();
    d.disconnect("cursor").unwrap();
    assert_eq!(through(&d), [None; 6]);
}

#[test]
fn a_settings_file_that_cannot_be_read_is_never_written() {
    for id in ALL {
        for broken in [
            "{\"mcpServers\": {\"cpersona\": {\"comm",
            "[mcp_servers.x\n",
            "{,}",
        ] {
            let d = Desk::new(&format!("broken-{id}"));
            d.settings(id, serde_json::json!({}));
            fs::write(d.file(id), broken).unwrap();
            refused(&d, id, Reason::Unreadable);
            assert_eq!(d.disconnect(id), Err(Reason::Unreadable), "{id}");
            assert_eq!(fs::read_to_string(d.file(id)).unwrap(), broken, "{id}");
            assert!(d.commands().is_empty(), "{id}");
        }
    }
    // What Cursor may accept, but is not JSON; and servers that are not an object.
    for body in ["{\n  // mine\n  \"mcpServers\": {}\n}", "[]", "\u{feff}{}"] {
        let d = Desk::new("not-json");
        d.settings("cursor", serde_json::json!({}));
        fs::write(d.file("cursor"), body).unwrap();
        assert_eq!(d.connect("cursor"), Err(Reason::Unreadable), "{body}");
        assert_eq!(fs::read_to_string(d.file("cursor")).unwrap(), body);
    }
    for servers in ["null", "[]", "\"x\""] {
        let body = format!("{{\"mcpServers\": {servers}}}");
        let d = Desk::new("no-object");
        d.settings("cursor", serde_json::json!({}));
        fs::write(d.file("cursor"), &body).unwrap();
        assert_eq!(d.connect("cursor"), Err(Reason::Unreadable), "{servers}");
        assert_eq!(fs::read_to_string(d.file("cursor")).unwrap(), body);
    }
}

#[test]
fn a_projects_file_that_cannot_be_read_does_not_block_claude_code() {
    let d = Desk::new("broken-project");
    let folder = d.root.join("work");
    let text = serde_json::json!({"projects": {folder.to_str().unwrap(): {}}}).to_string();
    d.write("home/.claude.json", &text);
    d.write("work/.mcp.json", "<<<<<<< ours\n{}\n");
    let row = d.row("code");
    assert!(!row.app.unreadable && row.blocked.is_none(), "{row:?}");
    assert!(d.connect("code").unwrap().app.ours);
    // Claude Code's own file is another matter.
    let d = Desk::new("broken-own");
    d.write("home/.claude.json", "<<<<<<< ours\n{}\n");
    refused(&d, "code", Reason::Unreadable);
}

#[test]
fn connecting_waits_for_the_setup_but_disconnecting_does_not() {
    for id in ALL {
        let mut d = Desk::new(&format!("setup-{id}"));
        d.set_up = false;
        refused(&d, id, Reason::NotSetUp);
        d.settings(id, serde_json::json!({NAME: d.ours()}));
        assert_eq!(d.row(id).blocked, None, "{id}: an entry of ours is there");
        assert!(!d.disconnect(id).unwrap().app.ours, "{id}");
    }
}

/// The setup offers an app that only the setup itself is in the way of, so what will
/// still be in the way after it has to be told before it.
#[test]
fn what_blocks_connecting_after_the_setup_is_told_before_it() {
    for set_up in [false, true] {
        let mut d = Desk::new(&format!("setup-hides-{set_up}"));
        d.set_up = set_up;
        let env = serde_json::json!({DB_PATH: d.store, "EMBEDDING_MODE": "http"});
        d.settings("code", serde_json::json!({"memory": uvx(env)}));
        for id in ALL.into_iter().filter(|id| !["code", "grok"].contains(id)) {
            refused(&d, id, Reason::StoreSettings);
        }
        // Another store's settings are in nobody's way.
        let env = serde_json::json!({DB_PATH: "/another.db", "EMBEDDING_MODE": "http"});
        d.settings("code", serde_json::json!({"memory": uvx(env)}));
        let blocked = d.row("codex").blocked;
        assert_eq!(blocked, (!set_up).then_some(Reason::NotSetUp));
    }
}

#[test]
fn an_app_that_is_not_here_or_whose_places_were_not_confirmed_is_left_alone() {
    let d = Desk::new("missing");
    fs::remove_dir_all(d.root.join("Applications")).unwrap();
    refused(&d, "desktop", Reason::Missing);
    assert_eq!(d.connect("nothing"), Err(Reason::Missing));

    for id in ALL {
        let mut d = Desk::new(&format!("unconfirmed-{id}"));
        d.confirmed = false;
        refused(&d, id, Reason::Unsupported);
        d.settings(id, serde_json::json!({NAME: d.ours()}));
        let before = fs::read(d.file(id)).unwrap();
        let row = d.row(id);
        assert!(row.app.ours && row.blocked == Some(Reason::Unsupported));
        assert_eq!(d.disconnect(id), Err(Reason::Unsupported), "{id}");
        assert_eq!(fs::read(d.file(id)).unwrap(), before, "{id}");
        assert!(d.commands().is_empty() && d.kept().is_empty());
    }
}

#[test]
fn another_app_that_configures_the_same_store_blocks_connecting() {
    // `with` is set on Claude Code's own CPersona beside the store's path.
    let blocked = |name: &str, store: Option<&str>, with: Json| {
        let d = Desk::new(name);
        let mut env = with;
        env[DB_PATH] = store.unwrap_or(&d.store).into();
        d.settings("code", serde_json::json!({"memory": uvx(env)}));
        d.row("cursor").blocked
    };
    let mode = serde_json::json!({"EMBEDDING_MODE": "http"});
    assert_eq!(
        blocked("configured", None, mode.clone()),
        Some(Reason::StoreSettings)
    );
    assert_eq!(
        blocked(
            "configured",
            None,
            serde_json::json!({"CPERSONA_RECALL_MODE": "x"})
        ),
        Some(Reason::StoreSettings)
    );
    // The version the app installs counts this one, though its name is a client's, and
    // these two when they are empty.
    for with in [
        serde_json::json!({"CPERSONA_AGENT_ID": "a"}),
        serde_json::json!({"EMBEDDING_API_URL": ""}),
        serde_json::json!({"EMBEDDING_MODEL": ""}),
    ] {
        let found = blocked("configured", None, with.clone());
        assert_eq!(found, Some(Reason::StoreSettings), "{with}");
    }
    // Another store, settings of the connection alone, one that is not set, and one
    // that is not CPersona's.
    assert_eq!(blocked("configured", Some("/another.db"), mode), None);
    for with in [
        serde_json::json!({}),
        serde_json::json!({"CPERSONA_TOOL_SURFACE": "full"}),
        serde_json::json!({"CPERSONA_LOCAL_SERVICE": "0", "CPERSONA_AUTH_TOKEN": "t"}),
        serde_json::json!({"EMBEDDING_MODE": ""}),
        serde_json::json!({"PATH": "/usr/bin"}),
    ] {
        assert_eq!(blocked("configured", None, with.clone()), None, "{with}");
    }
    let d = Desk::new("configured-refused");
    let env = serde_json::json!({DB_PATH: d.store, "EMBEDDING_MODE": "http"});
    d.settings("code", serde_json::json!({"memory": uvx(env)}));
    refused(&d, "cursor", Reason::StoreSettings);
}

/// The record of a service that runs for `store`, started with these settings.
fn service(store: &str, settings: &[&str]) -> Record {
    let settings: serde_json::Map<_, _> = settings
        .iter()
        .map(|name| (name.to_string(), "0123456789abcdef".into()))
        .collect();
    serde_json::from_value(serde_json::json!({
        "store": store, "port": 1, "token": "fixture-token-value", "proof": 1,
        "settings": settings,
    }))
    .unwrap()
}

#[test]
fn a_running_service_with_settings_the_entry_lacks_blocks_connecting() {
    // No app read here names the store: another program started its service.
    let mut d = Desk::new("service-configured");
    d.running = vec![
        service("/another.db", &[]),
        service(&d.store, &[DB_PATH, "EMBEDDING_MODE"]),
    ];
    for id in ALL {
        refused(&d, id, Reason::StoreSettings);
    }
    // One started as CPersona+'s own entry starts it, and one of another store.
    d.running = vec![
        service(&d.store, &[DB_PATH]),
        service("/another.db", &[DB_PATH, "EMBEDDING_MODE"]),
    ];
    for id in ALL {
        assert!(d.connect(id).unwrap().app.ours, "{id}");
    }
    // What is connected stays so, and can be removed, whatever runs.
    d.running = vec![service(&d.store, &["EMBEDDING_MODE"])];
    for id in ALL {
        assert_eq!(d.row(id).blocked, None, "{id}");
        assert!(!d.disconnect(id).unwrap().app.ours, "{id}");
    }
}

#[test]
fn a_store_a_newer_cpersona_opens_blocks_connecting() {
    let entry = |d: &Desk, requirement: &str, store: &str| {
        let mut entry = uvx(serde_json::json!({DB_PATH: store}));
        entry["args"] = vec![requirement].into();
        d.settings("code", serde_json::json!({"memory": entry}));
    };
    let mut d = Desk::new("newer");
    entry(&d, "cpersona@2.8.0", &d.store);
    for id in ALL.into_iter().filter(|id| !["code", "grok"].contains(id)) {
        refused(&d, id, Reason::Newer);
    }
    for (requirement, store) in [
        ("cpersona@2.7.0b1", d.store.as_str()),
        ("cpersona", &d.store),
        ("cpersona@2.8.0", "/another.db"),
    ] {
        entry(&d, requirement, store);
        assert_eq!(d.row("cursor").blocked, None, "{requirement} {store}");
    }
    // The store's service, whoever started it.
    d.running = vec![switch::serving(&d, "2.8.0", &[(DB_PATH, "0")])];
    refused(&d, "cursor", Reason::Newer);
    d.running = vec![switch::serving(&d, OURS, &[(DB_PATH, "0")])];
    assert_eq!(d.row("cursor").blocked, None);
}

#[test]
fn the_settings_decide_whether_a_command_worked_not_what_it_said() {
    for id in WITH_COMMAND {
        let d = Desk::new(&format!("said-{id}"));
        for (behaves, wanted) in [
            (Behaves::Fails, Err(Reason::Failed)),
            (Behaves::Lies, Err(Reason::Failed)),
            (Behaves::WorksAndFails, Ok(true)),
        ] {
            d.fake.behaves.set(behaves);
            assert_eq!(d.connect(id).map(|r| r.app.ours), wanted, "{id}");
        }
        for (behaves, wanted) in [
            (Behaves::Fails, Err(Reason::Failed)),
            (Behaves::Lies, Err(Reason::Failed)),
            (Behaves::WorksAndFails, Ok(false)),
        ] {
            d.fake.behaves.set(behaves);
            assert_eq!(d.disconnect(id).map(|r| r.app.ours), wanted, "{id}");
        }
        // An entry that opens another store than it was told is not a connection.
        d.fake.behaves.set(Behaves::Mangles);
        assert_eq!(d.connect(id), Err(Reason::Failed), "{id}");
        assert!(
            d.row(id).app.ours,
            "{id}: the row still shows what is there"
        );
    }
}

#[test]
fn without_the_apps_command_nothing_is_changed() {
    for id in WITH_COMMAND {
        let d = Desk::new(&format!("no-command-{id}"));
        d.settings(id, serde_json::json!({}));
        fs::remove_dir_all(d.root.join("bin")).unwrap();
        // A file of the command's name that cannot be started is not the command.
        #[cfg(unix)]
        for tool in ["claude", "codex", "agy", "grok"] {
            d.write(&format!("home/.local/bin/{tool}"), "");
        }
        let before = fs::read(d.file(id)).unwrap();
        assert_eq!(d.connect(id), Err(Reason::NoCommand), "{id}");
        assert_eq!(fs::read(d.file(id)).unwrap(), before, "{id}");
        assert!(d.kept().is_empty() && d.commands().is_empty(), "{id}");

        // A command is asked for only when there is something to change; until then the
        // answer is what the settings hold.
        assert!(
            !d.disconnect(id).unwrap().app.ours,
            "{id}: nothing to remove"
        );
        d.settings(id, serde_json::json!({NAME: uvx(serde_json::json!({}))}));
        assert_eq!(d.connect(id), Err(Reason::OtherInstall), "{id}");
        d.settings(id, serde_json::json!({NAME: d.ours()}));
        assert!(d.connect(id).unwrap().app.ours, "{id}: connected already");
        assert_eq!(d.disconnect(id), Err(Reason::NoCommand), "{id}");
        fs::write(d.file(id), "{").unwrap();
        assert_eq!(d.connect(id), Err(Reason::Unreadable), "{id}");
        assert_eq!(d.disconnect(id), Err(Reason::Unreadable), "{id}");
        assert!(d.kept().is_empty() && d.commands().is_empty(), "{id}");
    }
}

#[test]
fn a_command_is_found_where_it_is_known_to_be_then_on_the_login_shells_path() {
    let program = |d: &Desk, id: &str| {
        d.fake.calls.borrow_mut().clear();
        d.connect(id).unwrap();
        d.disconnect(id).unwrap();
        d.commands()[0].program.clone()
    };
    for (id, tool, own) in [
        ("code", "claude", "home/.claude/local/claude"),
        (
            "codex",
            "codex",
            "Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex",
        ),
        ("agy", "agy", "home/.local/bin/agy"),
        ("grok", "grok", "home/.grok/bin/grok"),
    ] {
        let d = Desk::new(&format!("found-{id}"));
        fs::remove_dir_all(d.root.join("bin")).unwrap();
        // Another line of the user's shell files, a folder relative to where this runs,
        // and one that has no such command.
        let far = d.program(&format!("far/{tool}"));
        *d.fake.shell_says.borrow_mut() = format!(
            "welcome\ncpersona-plus-path=here:{}:{}\nbye\n",
            d.root.join("none").display(),
            d.root.join("far").display(),
        );
        d.settings(id, serde_json::json!({}));
        assert_eq!(program(&d, id), far, "{id}");
        let path = var(&d.commands()[0], "PATH").unwrap().to_owned();
        let dirs: Vec<PathBuf> = std::env::split_paths(&path).collect();
        assert!(dirs.contains(&d.root.join("far")), "{path:?}");
        assert!(dirs.contains(&PathBuf::from("/usr/bin")), "{path:?}");
        assert!(dirs.iter().all(|dir| dir.is_absolute()), "{path:?}");

        let own = d.program(own);
        assert_eq!(program(&d, id), own, "{id}");
    }
}

#[test]
fn a_command_gets_the_home_whose_settings_were_read_and_nothing_else_of_this_apps() {
    let mut d = Desk::new("environment");
    d.env = [
        ("USER", "someone"),
        ("HOME", "/home/another"),
        ("CLAUDE_CONFIG_DIR", "/elsewhere"),
        ("CODEX_HOME", "/elsewhere"),
        ("API_TOKEN", "fixture-token-value"),
    ]
    .map(|(k, v)| (k.into(), v.into()))
    .to_vec();
    d.places.codex_home = Some(d.root.join("codex"));
    for id in WITH_COMMAND {
        d.connect(id).unwrap();
    }
    assert!(d.root.join("codex/config.toml").exists());
    let calls = d.fake.calls.borrow();
    assert_eq!(calls.len(), 8, "the login shell and the command, each");
    for call in calls.iter() {
        let mut names: Vec<&str> = call.env.iter().map(|(n, _)| n.to_str().unwrap()).collect();
        names.sort();
        let shell = call.program == Path::new("/some/shell");
        assert_eq!(
            names,
            if shell {
                vec!["HOME", "PATH", "USER"]
            } else {
                vec!["CODEX_HOME", "HOME", "PATH", "USER"]
            }
        );
        assert_eq!(var(call, "HOME"), Some(d.places.home.as_os_str()));
        assert!(call.limit.is_some(), "a command that hangs is stopped");
    }
}

#[test]
fn only_entries_that_start_the_launcher_are_removed_whatever_their_name() {
    for id in ALL {
        let d = Desk::new(&format!("only-ours-{id}"));
        d.settings(
            id,
            serde_json::json!({
                "mine": d.ours(),
                "second": d.ours(),
                NAME: uvx(serde_json::json!({})),
            }),
        );
        let row = d.disconnect(id).unwrap();
        assert!(row.app.other && !row.app.ours, "{id}");
        assert_eq!(row.blocked, Some(Reason::OtherInstall), "{id}");
        let names: Vec<String> = d.servers(id).keys().cloned().collect();
        assert_eq!(names, [NAME, "files"], "{id}");
        assert_eq!(d.servers(id)[NAME]["command"], "uvx", "{id}");
    }
}

#[cfg(unix)]
#[test]
fn an_entry_that_starts_a_link_to_the_launcher_is_connected_and_can_be_removed() {
    for id in ALL {
        let d = Desk::new(&format!("linked-{id}"));
        let link = d.link_to_launcher("home/.local/bin");
        let mut entry = d.ours();
        entry["command"] = link.to_str().unwrap().into();
        d.settings(id, serde_json::json!({NAME: entry}));
        let row = d.row(id);
        assert!(row.app.ours && !row.app.other, "{id}: {row:?}");
        assert_eq!((row.blocked, row.switch_blocked), (None, None), "{id}");
        // It is not added a second time.
        let before = fs::read(d.file(id)).unwrap();
        assert_eq!(d.connect(id), Ok(row), "{id}");
        assert_eq!(fs::read(d.file(id)).unwrap(), before, "{id}");
        assert!(!d.disconnect(id).unwrap().app.ours, "{id}");
        let names: Vec<String> = d.servers(id).keys().cloned().collect();
        assert_eq!(names, ["files"], "{id}");
        assert!(link.exists(), "{id}: the link itself is not the entry's");
    }
}

#[test]
fn an_entry_this_app_did_not_write_in_a_folders_own_settings_is_left_and_said_so() {
    let d = Desk::new("local-ours");
    let folder = d.root.join("work");
    let text = serde_json::json!({
        "projects": {folder.to_str().unwrap(): {"mcpServers": {NAME: d.ours()}}}
    })
    .to_string();
    d.write("home/.claude.json", &text);
    assert_eq!(d.disconnect("code"), Err(Reason::Failed));
    assert!(d.commands().is_empty());
    assert_eq!(fs::read_to_string(d.file("code")).unwrap(), text);
}

#[test]
fn the_newest_copies_of_each_app_are_kept_and_without_a_copy_nothing_is_changed() {
    let d = Desk::new("copies");
    d.settings("cursor", serde_json::json!({}));
    d.write("copies/code-0000000000001.json", "claude's");
    for n in 0..COPIES + 3 {
        d.write(&format!("copies/cursor-{n:013}.json"), &n.to_string());
    }
    d.connect("cursor").unwrap();
    let kept = d.kept();
    assert_eq!(kept.len(), COPIES + 1);
    assert_eq!(kept[0].1, b"claude's");
    // The oldest went; the newest is of the file as it was.
    assert_eq!(kept[1].1, b"4");
    assert!(
        kept[COPIES].1.starts_with(b"{"),
        "{:?}",
        kept[COPIES].1.get(..9)
    );

    // A name of another form is not one of them.
    d.write("copies/cursor-mine.json", "the user's");
    d.disconnect("cursor").unwrap();
    assert_eq!(d.kept().len(), COPIES + 2);

    for id in ALL {
        let d = Desk::new(&format!("no-copy-{id}"));
        d.settings(id, serde_json::json!({}));
        d.write("copies", "a file where the folder should be");
        let before = fs::read(d.file(id)).unwrap();
        assert_eq!(d.connect(id), Err(Reason::NoCopy), "{id}");
        assert_eq!(fs::read(d.file(id)).unwrap(), before, "{id}");
        assert!(d.commands().is_empty(), "{id}");
    }
}

#[test]
fn a_new_copy_is_kept_though_the_clock_was_set_back() {
    for id in ALL {
        let d = Desk::new(&format!("clock-{id}"));
        let past = |n: usize| format!("{id}-{:013}", 9_000_000_000_000 + n);
        for n in 0..COPIES {
            d.write(&format!("copies/{}.json", past(n)), &n.to_string());
        }
        d.settings(id, serde_json::json!({"one": d.ours(), "two": d.ours()}));
        let before = fs::read(d.file(id)).unwrap();
        assert!(!d.disconnect(id).unwrap().app.ours, "{id}");
        let kept = d.kept();
        assert_eq!(kept.len(), COPIES, "{id}");
        // An app's command removes one entry at a time, and each time after a copy.
        let made = if WITH_COMMAND.contains(&id) { 2 } else { 1 };
        assert_eq!(kept[COPIES - made].1, before, "{id}");
        for (i, (name, _)) in kept.iter().enumerate() {
            assert!(name.starts_with(&past(i + made)), "{id}: {name}");
        }
    }
}

#[test]
fn when_no_copy_can_be_made_part_way_the_settings_tell_what_was_done() {
    for id in WITH_COMMAND {
        let d = Desk::new(&format!("part-way-{id}"));
        d.settings(id, serde_json::json!({"one": d.ours(), "two": d.ours()}));
        d.fake.behaves.set(Behaves::LeavesNoRoom);
        // Not that nothing was changed: one entry is gone.
        assert_eq!(d.disconnect(id), Err(Reason::Failed), "{id}");
        assert_eq!(d.commands().len(), 1, "{id}");
        assert_eq!(d.servers(id).len(), 2, "{id}");
        assert!(d.row(id).app.ours, "{id}");
    }
}

#[cfg(unix)]
#[test]
fn copies_are_the_users_alone_and_a_settings_file_keeps_its_permissions() {
    use std::os::unix::fs::PermissionsExt;
    let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
    for (id, bits) in [("cursor", 0o644), ("desktop", 0o600), ("cursor", 0o640)] {
        let d = Desk::new(&format!("mode-{id}-{bits:o}"));
        d.settings(id, serde_json::json!({}));
        fs::set_permissions(d.file(id), fs::Permissions::from_mode(bits)).unwrap();
        d.connect(id).unwrap();
        assert_eq!(mode(&d.file(id)), bits, "{id}");
        assert_eq!(mode(&d.copies()), 0o700);
        assert_eq!(mode(&d.copies().join(&d.kept()[0].0)), 0o600);
    }
    // A file that was not there is the user's alone.
    let d = Desk::new("mode-new");
    d.connect("cursor").unwrap();
    assert_eq!(mode(&d.file("cursor")), 0o600);
}

#[cfg(unix)]
#[test]
fn a_settings_file_that_is_a_link_stays_one() {
    let d = Desk::new("link");
    let real = d.write("dotfiles/mcp.json", "{}\n");
    let link = d.file("cursor");
    fs::create_dir_all(link.parent().unwrap()).unwrap();
    std::os::unix::fs::symlink(&real, &link).unwrap();
    d.connect("cursor").unwrap();
    assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
    assert!(fs::read_to_string(&real).unwrap().contains(DB_PATH));
}

#[test]
fn a_file_changed_while_it_was_edited_is_left_as_the_other_program_wrote_it() {
    let d = Desk::new("changed");
    d.settings("cursor", serde_json::json!({}));
    let file = d.file("cursor");
    let edit = |now: &dyn Fn()| {
        let all = apps(&d.places);
        let app = named(&all, "cursor").unwrap();
        d.with(|c| {
            c.edit(app, |servers| {
                now();
                servers.clear();
                Ok(())
            })
        })
    };
    assert_eq!(
        edit(&|| fs::write(&file, "{\"theirs\": 1}").unwrap()),
        Err(Reason::Changed)
    );
    assert_eq!(fs::read_to_string(&file).unwrap(), "{\"theirs\": 1}");
    assert_eq!(
        edit(&|| fs::remove_file(&file).unwrap()),
        Err(Reason::Changed)
    );
    assert!(!file.exists());
    // It came where there was none.
    assert_eq!(
        edit(&|| fs::write(&file, "{}").unwrap()),
        Err(Reason::Changed)
    );
    assert_eq!(fs::read_to_string(&file).unwrap(), "{}");
    let left: Vec<_> = fs::read_dir(file.parent().unwrap())
        .unwrap()
        .flatten()
        .map(|e| e.file_name())
        .collect();
    assert_eq!(left, ["mcp.json"], "no unfinished file is left");
    assert_eq!(edit(&|| {}), Ok(()));
}

#[test]
fn a_cpersona_that_came_after_the_check_stops_the_edit() {
    for (name, entry) in [
        (NAME, serde_json::json!({"command": "some-other-program"})),
        ("memory", uvx(serde_json::json!({}))),
    ] {
        let d = Desk::new("came-after");
        d.settings("cursor", serde_json::json!({name: entry}));
        let before = fs::read(d.file("cursor")).unwrap();
        let all = apps(&d.places);
        let app = named(&all, "cursor").unwrap();
        let launcher = Path::new(d.launcher());
        assert_eq!(d.with(|c| c.add(app, launcher)), Err(Reason::Changed));
        assert_eq!(fs::read(d.file("cursor")).unwrap(), before);
    }
}

#[test]
fn what_is_checked_is_what_the_settings_hold_once_the_command_was_found() {
    // The settings change while the login shell starts.
    let d = Desk::new("slow-shell");
    d.settings("codex", serde_json::json!({}));
    let theirs = serde_json::json!({NAME: uvx(serde_json::json!({}))});
    *d.fake.while_shell_starts.borrow_mut() = Some((d.file("codex"), theirs));
    assert_eq!(d.connect("codex"), Err(Reason::OtherInstall));
    assert_eq!(d.servers("codex")[NAME]["command"], "uvx");

    let d = Desk::new("slow-shell-off");
    d.settings("codex", serde_json::json!({NAME: d.ours()}));
    let theirs = serde_json::json!({NAME: uvx(serde_json::json!({}))});
    *d.fake.while_shell_starts.borrow_mut() = Some((d.file("codex"), theirs));
    assert!(d.disconnect("codex").unwrap().app.other);
    assert_eq!(d.servers("codex")[NAME]["command"], "uvx");
    assert!(d.commands().is_empty());
}

/// `edited` with an entry `new` added.
fn plus(text: &str) -> Result<String, Reason> {
    edited(text, |servers| {
        servers.push(("new".into(), entry(Path::new("/l"), settings("/s"))?));
        Ok(())
    })
}

#[test]
fn every_other_value_keeps_its_place_and_its_text() {
    // Numbers that another writer would spell another way, a name with an escape, and
    // four spaces of indent.
    let text = r#"{
    "z": 1.10,
    "big": 12345678901234567890123,
    "mcpServers": {
        "b": {
            "command": "x",
            "n": 1e3
        }
    },
    "a": [1, 2,3],
    "name": "\u00e9"
}
"#;
    let wanted = r#"{
    "z": 1.10,
    "big": 12345678901234567890123,
    "mcpServers": {
        "b": {
            "command": "x",
            "n": 1e3
        },
        "new": {
            "type": "stdio",
            "command": "/l",
            "args": [],
            "env": {
                "CPERSONA_DB_PATH": "/s"
            }
        }
    },
    "a": [1, 2,3],
    "name": "\u00e9"
}
"#;
    assert_eq!(plus(text).unwrap(), wanted);
    // And taking the entry out gives the file back.
    let back = edited(wanted, |servers| {
        servers.retain(|(name, _)| name != "new");
        Ok(())
    });
    assert_eq!(back.unwrap(), text);
}

#[test]
fn a_file_without_servers_gets_them_last_and_an_empty_file_becomes_one() {
    let new = |indent: &str| {
        let lines = [
            "\"mcpServers\": {",
            "  \"new\": {",
            "    \"type\": \"stdio\",",
            "    \"command\": \"/l\",",
            "    \"args\": [],",
            "    \"env\": {",
            "      \"CPERSONA_DB_PATH\": \"/s\"",
            "    }",
            "  }",
            "}",
        ];
        lines
            .iter()
            .map(|l| format!("{indent}{}", l.replace("  ", indent)))
            .collect::<Vec<_>>()
            .join("\n")
    };
    assert_eq!(
        plus("{\n\t\"preferences\": {}\n}").unwrap(),
        format!("{{\n\t\"preferences\": {{}},\n{}\n}}", new("\t"))
    );
    for empty in ["", " ", "{}"] {
        assert_eq!(plus(empty).unwrap(), format!("{{\n{}\n}}", new("  ")));
    }
    // Of a name given twice, readers take the last, so that one gets the entry.
    let twice = r#"{"mcpServers": {"lost": {}}, "mcpServers": {"used": {}}}"#;
    let after: Json = serde_json::from_str(&plus(twice).unwrap()).unwrap();
    let names: Vec<_> = after["mcpServers"].as_object().unwrap().keys().collect();
    assert_eq!(names, ["new", "used"]);
}

/// A store as CPersona notes it, its last service `configured` besides its path or not.
fn note(path: &str, configured: Option<bool>) -> Noted {
    let more = |more: bool| more.then(|| ("EMBEDDING_MODE".to_owned(), "http".to_owned()));
    Noted {
        path: path.to_owned(),
        last_used: None,
        settings: configured.map(|c| more(c).into_iter().collect()),
    }
}

#[test]
fn an_entry_names_the_store_the_ai_apps_share_or_the_one_the_screens_show() {
    let d = Desk::new("store");
    let store = |name: &str| d.write(name, "").to_str().unwrap().to_owned();
    let (a, b, c) = (store("a.db"), store("b.db"), store("c.db"));
    let gone = d.root.join("gone.db").to_str().unwrap().to_owned();
    let noted =
        |paths: &[&String]| -> Vec<Noted> { paths.iter().map(|p| note(p, Some(false))).collect() };
    let used = |paths: &[&String], ours: bool| -> Vec<Used> {
        let used = |p: &&String| Used {
            path: p.to_string(),
            ours,
        };
        paths.iter().map(used).collect()
    };
    let home = Path::new("/home/someone");
    let named = |running: &[&String], used: &[Used], noted: &[Noted]| {
        let running: Vec<&str> = running.iter().map(|s| s.as_str()).collect();
        store_to_name(None, &running, used, &[], noted, home)
    };
    let pick = |running: &[&String], configured: &[&String], noted: &[Noted]| {
        named(running, &used(configured, false), noted)
    };
    // Of the stores AI apps use, the one whose service runs, though another was used
    // later and the screens show one that no app uses.
    assert_eq!(pick(&[&c, &b], &[&a, &b], &noted(&[&c, &a, &b])), b);
    // None of them runs: the last used, not the one that runs for another program.
    assert_eq!(pick(&[&c], &[&a, &b], &noted(&[&c, &b, &a])), b);
    assert_eq!(pick(&[&c], &[&a], &noted(&[&c])), a);
    // CPersona noted none of them: the first listed.
    assert_eq!(pick(&[&c], &[&b, &a], &noted(&[&c])), b);
    // One whose file is not there comes after those in use, and before any that is not.
    assert_eq!(pick(&[], &[&gone, &a], &noted(&[&c])), a);
    assert_eq!(pick(&[&c], &[&gone], &noted(&[&a])), c);
    assert_eq!(pick(&[], &[&gone], &noted(&[&c])), gone);
    let lost = d.root.join("lost.db").to_str().unwrap().to_owned();
    assert_eq!(pick(&[], &[&lost, &gone], &noted(&[&c])), lost);
    // CPersona+'s own entry names one that waits for its first use.
    assert_eq!(named(&[&c], &used(&[&gone], true), &noted(&[&c])), gone);
    // They use none: the one the screens show, whatever was used before.
    assert_eq!(pick(&[&c, &b], &[], &noted(&[&a])), c);
    assert_eq!(pick(&[&c], &[], &noted(&[&c, &a])), c);
    // One used after it comes first, if it is there and was used with its path alone: that
    // service may be one that never stops.
    assert_eq!(pick(&[&c], &[], &noted(&[&a, &b, &c])), a);
    assert_eq!(pick(&[&c], &[&gone], &noted(&[&a, &c])), a);
    assert_eq!(pick(&[&c], &[], &noted(&[&gone, &c, &a])), c);
    for settings in [Some(true), None] {
        let since = [note(&a, settings), note(&c, Some(false))];
        assert_eq!(pick(&[&c], &[], &since), c);
    }
    // But not while an AI app's settings name the one that runs, be it for one folder only:
    // the note does not tell how long a service was used. Nor before another that runs.
    let since = noted(&[&a, &b, &c]);
    let with = |named: &String| {
        let running = [b.as_str(), c.as_str()];
        store_to_name(
            None,
            &running,
            &[],
            std::slice::from_ref(named),
            &since,
            home,
        )
    };
    assert_eq!(
        [with(&c), with(&b), with(&gone)],
        [&c, &b, &a].map(Clone::clone)
    );
    // Used last itself, it stays the one, also with settings an entry does not carry.
    let last = [note(&c, Some(true)), note(&a, Some(false))];
    assert_eq!(pick(&[&c], &[], &last), c);
    // But not before one the AI apps use.
    assert_eq!(pick(&[&c], &[&b], &noted(&[&a, &c, &b])), b);
    // None runs either: the last CPersona opened that is still there.
    assert_eq!(pick(&[], &[], &noted(&[&gone, &b, &a])), b);
    let relative = "Cargo.toml".to_owned();
    assert_eq!(pick(&[], &[], &noted(&[&relative, &a])), a);
    // Nothing is known: a new one.
    let new = home.join(".cpersona").join("memory.db");
    assert_eq!(pick(&[], &[], &noted(&[&gone])), new.to_str().unwrap());
}

/// The choice of a new store at `path`.
fn new_one(path: &str) -> Chosen {
    Chosen {
        path: path.to_owned(),
        new: Some(path.to_owned()),
    }
}

#[test]
fn a_store_the_user_chose_is_named_whatever_else_there_is() {
    let mut d = Desk::new("chosen");
    let store = |name: &str| d.write(name, "").to_str().unwrap().to_owned();
    let (there, shown) = (store("there.db"), store("shown.db"));
    let own = |name: &str| {
        let path = d.places.home.join(".cpersona").join(name);
        path.to_str().unwrap().to_owned()
    };
    let (first, second, third) = (own("memory.db"), own("memory-2.db"), own("memory-3.db"));
    let offers = |existing: &str, new: &str| Offered {
        existing: Some(existing)
            .filter(|path| !path.is_empty())
            .map(str::to_owned),
        new: new.to_owned(),
    };
    // With no store there is nothing to choose between.
    assert_eq!(d.offered(), offers("", &first));

    // Another install's app uses one, and CPersona+ connected another app to it.
    d.settings(
        "code",
        serde_json::json!({NAME: uvx(serde_json::json!({DB_PATH: there}))}),
    );
    let ours = serde_json::json!({"command": d.launcher(), "env": {DB_PATH: there}});
    d.settings("cursor", serde_json::json!({NAME: ours}));
    d.running = vec![service(&shown, &[DB_PATH])];
    d.noted = vec![note(&there, Some(false))];
    assert_eq!(d.offered(), offers(&there, &first));
    // A new one takes no path a file is at, nor one a link that leads nowhere is at.
    d.write("home/.cpersona/memory.db", "");
    assert_eq!(d.offered(), offers(&there, &second));
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(own("gone.db"), &second).unwrap();
        assert_eq!(d.offered(), offers(&there, &third));
        fs::remove_file(&second).unwrap();
    }

    // The new one is chosen: every later entry names it, before its file is there.
    let before = (d.servers("code"), d.servers("cursor"));
    d.chosen = Some(new_one(&second));
    d.store = d.store_to_name();
    assert_eq!(d.store, second);
    assert!(d.connect("codex").unwrap().app.ours);
    assert_eq!(d.servers("codex")[NAME]["env"][DB_PATH], second.as_str());
    // The apps that are connected already keep their store.
    assert_eq!((d.servers("code"), d.servers("cursor")), before);
    // It is still the new one, though an app names it now, and the other is still there to
    // go back to.
    fs::remove_file(d.file("code")).unwrap();
    d.noted = vec![note(&second, None)];
    assert_eq!(d.offered(), offers(&there, &second));
    // Nor does it move when another name is free again.
    fs::remove_file(&first).unwrap();
    assert_eq!(d.offered(), offers(&there, &second));
    d.write("home/.cpersona/memory.db", "");

    // The other way round, the one that is there is named though another one is used.
    d.chosen = Some(Chosen {
        path: there.clone(),
        new: None,
    });
    assert_eq!(d.store_to_name(), there);
    assert_eq!(d.offered(), offers(&there, &second));
}

#[test]
fn a_store_that_was_there_when_it_was_chosen_is_not_named_once_it_is_gone() {
    let mut d = Desk::new("chosen-gone");
    let store = |name: &str| d.write(name, "").to_str().unwrap().to_owned();
    let (mine, theirs) = (store("mine.db"), store("theirs.db"));
    let own = d.places.home.join(".cpersona/memory.db");
    let own = own.to_str().unwrap().to_owned();
    let uses = |path: &str| serde_json::json!({NAME: uvx(serde_json::json!({DB_PATH: path}))});
    d.settings("code", uses(&theirs));
    let kept = d.root.join("settings.json");
    let choice = Chosen {
        path: mine.clone(),
        new: None,
    };
    general::choose(&kept, choice).unwrap();
    let now = |d: &mut Desk| {
        d.chosen = general::chosen(&kept);
        d.store = d.store_to_name();
        d.store.clone()
    };
    assert_eq!(now(&mut d), mine);

    // The store in use is named, and the setup offers no new one at the old path.
    fs::remove_file(&mine).unwrap();
    assert_eq!(now(&mut d), theirs);
    let offered = d.offered();
    assert_eq!((offered.existing, offered.new), (Some(theirs), own.clone()));
    // With only one an entry would be refused by, the row says that a new one is begun.
    fs::remove_file(d.file("code")).unwrap();
    d.noted = vec![note(d.store.as_str(), Some(true))];
    assert_eq!(now(&mut d), own);
    assert!(d.row("cursor").new_store);
    d.write("mine.db", "");
    assert_eq!(now(&mut d), mine);
    assert!(!d.row("cursor").new_store);
}

#[test]
fn a_store_a_program_not_read_here_configures_is_left_to_it_when_its_service_ended() {
    let mut d = Desk::new("noted-configured");
    let theirs = d.write("theirs.db", "").to_str().unwrap().to_owned();
    let old = d.write("old.db", "").to_str().unwrap().to_owned();
    let own = |name: &str| {
        let path = d.places.home.join(".cpersona").join(name);
        path.to_str().unwrap().to_owned()
    };
    let (first, second, third) = (own("memory.db"), own("memory-2.db"), own("memory-3.db"));

    // While its service runs the screens show that store, and the rows say why not.
    d.running = vec![service(&theirs, &[DB_PATH, "EMBEDDING_MODE"])];
    d.noted = vec![note(&theirs, Some(true))];
    d.store = d.store_to_name();
    assert_eq!(d.store, theirs);
    refused(&d, "cursor", Reason::StoreSettings);

    // Once it ended, an entry names another store, and no row is blocked for good.
    d.running.clear();
    d.store = d.store_to_name();
    assert_eq!(d.store, first);
    for id in ALL {
        assert!(d.connect(id).unwrap().app.ours, "{id}");
        assert_eq!(d.servers(id)[NAME]["env"][DB_PATH], first.as_str(), "{id}");
        assert_eq!(d.store_to_name(), first, "the next app shares it");
    }
    for id in ALL {
        d.disconnect(id).unwrap();
    }

    // One used before it with its path alone is taken, and one is not when CPersona noted
    // no settings of it: what opens it is not known.
    d.noted.push(note(&old, None));
    assert_eq!(d.store_to_name(), first);
    d.noted[1].settings = note("", Some(false)).settings;
    assert_eq!(d.store_to_name(), old);
    d.noted.pop();

    // CPersona+'s own name is no exception, and one that says nothing is still its own.
    d.noted.push(note(&first, None));
    assert_eq!(d.store_to_name(), first);
    d.noted[1].settings = note("", Some(false)).settings;
    assert_eq!(d.store_to_name(), first);
    d.noted[1].settings = note("", Some(true)).settings;
    assert_eq!(d.store_to_name(), second);
    d.noted.push(note(&second, Some(true)));
    assert_eq!(d.store_to_name(), third);
}

#[test]
fn a_store_an_app_uses_is_blocked_by_the_settings_its_last_service_had() {
    // Claude Code's entry gives the path alone, and another program opened the store last.
    let mut d = Desk::new("noted-used");
    d.store = d.write("a.db", "").to_str().unwrap().to_owned();
    let env = serde_json::json!({DB_PATH: d.store});
    d.settings("code", serde_json::json!({"memory": uvx(env)}));
    d.noted = vec![note("/another.db", Some(false)), note(&d.store, Some(true))];
    assert_eq!(d.store_to_name(), d.store);
    refused(&d, "cursor", Reason::StoreSettingsLast);
    // A service that runs tells more than the last one did.
    d.running = vec![service(&d.store, &[DB_PATH])];
    assert_eq!(d.row("cursor").blocked, None);
    d.running.push(service(&d.store, &["EMBEDDING_MODE"]));
    assert_eq!(d.row("cursor").blocked, Some(Reason::StoreSettings));
    // So does Claude Code when it uses the store: its service is then the last.
    d.running.clear();
    d.noted[1].settings = note("", Some(false)).settings;
    assert_eq!(d.row("cursor").blocked, None);
    d.noted[1].settings = note("", None).settings;
    assert_eq!(d.row("cursor").blocked, None);
    // One file can be noted twice, and the first note that tells counts.
    d.noted.push(note(&d.store, Some(true)));
    assert_eq!(d.row("cursor").blocked, Some(Reason::StoreSettingsLast));
}

#[test]
fn a_store_only_one_folders_settings_name_is_not_the_one_the_apps_share() {
    let mut d = Desk::new("folder-store");
    let shown = d.write("memory.db", "").to_str().unwrap().to_owned();
    let tried = d.write("tried.db", "").to_str().unwrap().to_owned();
    let entry = |path: &str| uvx(serde_json::json!({DB_PATH: path}));
    let folder = d.root.join("work");
    let text = serde_json::json!({
        "projects": {folder.to_str().unwrap(): {"mcpServers": {NAME: entry(&tried)}}}
    });
    d.write("home/.claude.json", &text.to_string());
    d.write(
        "work/.mcp.json",
        &serde_json::json!({"mcpServers": {NAME: entry(&tried)}}).to_string(),
    );
    d.running = vec![service(&shown, &[DB_PATH])];
    assert_eq!(d.store_to_name(), shown);
    // Named by the user's own settings, the same store is shared.
    d.settings("codex", serde_json::json!({NAME: entry(&tried)}));
    assert_eq!(d.store_to_name(), tried);
    // Once its file is gone, only CPersona+'s own entry still stands for it.
    fs::remove_file(&tried).unwrap();
    assert_eq!(d.store_to_name(), shown);
    let ours = serde_json::json!({"command": d.launcher(), "env": {DB_PATH: tried}});
    d.settings("cursor", serde_json::json!({NAME: ours}));
    assert_eq!(d.store_to_name(), tried);
}

#[test]
fn a_running_store_that_only_a_folders_settings_name_is_the_one_in_use() {
    let mut d = Desk::new("folder");
    let store = |name: &str| d.write(name, "").to_str().unwrap().to_owned();
    let (mine, tried) = (store("mine.db"), store("tried.db"));
    d.running = vec![service(&mine, &[DB_PATH])];
    d.noted = vec![note(&tried, Some(false)), note(&mine, Some(false))];
    assert_eq!(d.store_to_name(), tried);
    let entry = serde_json::json!({"command": "uvx", "args": ["cpersona"], "env": {DB_PATH: mine}});
    let folder = serde_json::json!({"mcpServers": {NAME: entry}});
    let file = serde_json::json!({"projects": {"/work": folder}});
    fs::write(d.file("code"), file.to_string()).unwrap();
    assert_eq!(d.store_to_name(), mine);
    assert_eq!(d.offered().existing, Some(mine));
}

#[cfg(unix)]
#[test]
fn an_entry_spells_the_store_as_the_other_apps_settings_do() {
    let d = Desk::new("spelling");
    let real = d.write("real.db", "");
    let link = d.root.join("link.db");
    std::os::unix::fs::symlink(&real, &link).unwrap();
    let link = link.to_str().unwrap().to_owned();
    let running = [real.to_str().unwrap()];
    let home = Path::new("/home/someone");
    let used = [Used {
        path: link.clone(),
        ours: false,
    }];
    assert_eq!(store_to_name(None, &running, &used, &[], &[], home), link);
}

#[test]
fn one_change_of_an_apps_settings_runs_at_a_time() {
    let changing = Changing::default();
    let turn = changing.turn("code").unwrap();
    assert!(changing.turn("code").is_none());
    let other = changing.turn("codex").expect("another app's settings");
    drop(turn);
    assert!(changing.turn("codex").is_none(), "that one is still held");
    assert!(changing.turn("code").is_some());
    drop(other);
}

#[test]
fn a_row_carries_no_path_and_no_setting() {
    let d = Desk::new("no-leak");
    d.settings(
        "cursor",
        serde_json::json!({NAME: uvx(serde_json::json!({
            DB_PATH: "/home/someone/secret.db", "TOKEN": "fixture-token-value"
        }))}),
    );
    assert_eq!(
        serde_json::to_value(d.row("cursor")).unwrap(),
        serde_json::json!({
            "id": "cursor", "present": true, "ours": false, "other": true,
            "unreadable": false, "blocked": "other_install", "through": null,
            "plugin": null, "local": "other", "remote": null,
            "switch_blocked": null, "undo": null, "new_store": false
        })
    );
    // Of a server and of a connector only that there is one, or was, is told.
    d.settings(
        "cursor",
        serde_json::json!({NAME: {"url": "https://user:secret@cpersona.example/mcp?key=secret"}}),
    );
    let seen = r#"{"claudeAiMcpEverConnected":["claude.ai secret CPersona"]}"#;
    d.write("home/.claude.json", seen);
    let [code, cursor] = ["code", "cursor"].map(|id| serde_json::to_value(d.row(id)).unwrap());
    assert_eq!(
        (&cursor["remote"], &cursor["local"]),
        (&"set".into(), &Json::Null)
    );
    assert_eq!(
        (&code["remote"], &code["other"]),
        (&"seen".into(), &false.into())
    );
    for row in [code, cursor] {
        let said = row.to_string();
        assert!(
            !said.contains("secret") && !said.contains("example"),
            "{said}"
        );
    }
    assert_eq!(
        serde_json::to_value(Failure::from(Reason::NoCommand)).unwrap(),
        serde_json::json!({"reason": "no_command"})
    );
}

#[test]
fn a_row_tells_a_cpersona_here_from_one_on_a_server_and_one_known_to_have_no_service() {
    let pinned = |package: &str| serde_json::json!({"command": "uvx", "args": [package]});
    let off = |mut entry: Json| {
        entry["enabled"] = false.into();
        entry
    };
    let old = || pinned("cpersona==2.6.19");
    let unknown = || uvx(serde_json::json!({}));
    let server = || serde_json::json!({"url": "https://memory.example/mcp"});
    let relay = serde_json::json!({
        "command": "python3", "args": ["-m", "cpersona.proxy_stdio"],
        "env": {"CPERSONA_REMOTE_URL": "https://memory.example/mcp", DB_PATH: "/a.db"},
    });
    let (is_old, other) = (Some(Local::Old), Some(Local::Other));
    let set = Some(Remote::Set);
    let d = Desk::new("told-apart");
    for (servers, local, remote) in [
        (serde_json::json!({"a": old()}), is_old, None),
        (
            serde_json::json!({"a": pinned("cpersona@2.6")}),
            is_old,
            None,
        ),
        // The first of 2.7 has the service, before its release too.
        (
            serde_json::json!({"a": pinned("cpersona==2.7.0a1")}),
            other,
            None,
        ),
        (
            serde_json::json!({"a": pinned("cpersona==2.7.0")}),
            other,
            None,
        ),
        // A version that is not known is not called old.
        (serde_json::json!({"a": unknown()}), other, None),
        (serde_json::json!({"a": old(), "b": unknown()}), other, None),
        (serde_json::json!({"a": unknown(), "b": old()}), other, None),
        (serde_json::json!({"a": old(), "b": old()}), is_old, None),
        (serde_json::json!({"my-cpersona": server()}), None, set),
        (serde_json::json!({"cpersona": relay}), None, set),
        (
            serde_json::json!({"a": old(), "cpersona": server()}),
            is_old,
            set,
        ),
        // One that is turned off is not used.
        (
            serde_json::json!({"a": off(old()), "cpersona": off(server())}),
            None,
            None,
        ),
        (
            serde_json::json!({"a": d.ours(), "memory": server()}),
            None,
            None,
        ),
    ] {
        let _ = fs::remove_file(d.file("cursor"));
        d.settings("cursor", servers.clone());
        let row = d.row("cursor");
        assert_eq!((row.local, row.remote), (local, remote), "{servers}");
    }
}

#[test]
fn a_server_known_by_its_address_is_neither_switched_nor_removed_nor_connected_beside() {
    for id in ALL {
        let d = Desk::new(&format!("server-{id}"));
        let server = serde_json::json!({"url": "https://cpersona.example/mcp"});
        d.settings(id, serde_json::json!({"memory": server}));
        let before = fs::read(d.file(id)).unwrap();
        let row = d.row(id);
        assert_eq!(row.blocked, Some(Reason::OtherInstall), "{id}");
        assert_eq!(row.switch_blocked, Some(Reason::Remote), "{id}");
        assert_eq!(d.connect(id), Err(Reason::OtherInstall), "{id}");
        d.disconnect(id).unwrap();
        assert_eq!(fs::read(d.file(id)).unwrap(), before, "{id}");
    }
}

/// Connects and disconnects with each AI app's real command that is on this computer, the
/// plugin of those that take one included, in a temporary home, found through a real login
/// shell. Run by hand when an app changes its command:
/// `cargo test --locked connections::write::tests::live -- --ignored --nocapture`
#[cfg(target_os = "macos")]
#[test]
#[ignore = "runs the AI apps' own commands"]
fn live() {
    let mut d = Desk::with_package("live");
    fs::remove_dir_all(d.root.join("bin")).unwrap();
    let real = PathBuf::from(std::env::var_os("HOME").unwrap());
    d.write(
        "home/.zshrc",
        &format!(
            "echo welcome\nexport PATH='{0}/.local/bin:{0}/.grok/bin:/opt/homebrew/bin':$PATH\n",
            real.display()
        ),
    );
    d.env = std::env::vars_os().collect();
    // The ChatGPT app's own copy of Codex's command is one of the known places.
    d.places.app_dirs.push("/Applications".into());
    for id in WITH_COMMAND {
        d.settings(id, serde_json::json!({}));
        let work = |change: fn(&Connector, &str) -> Result<Row, Failure>| {
            d.with(|c| {
                let connector = Connector {
                    sys: &Host,
                    shell: Some(Path::new("/bin/zsh")),
                    ..*c
                };
                change(&connector, id).map_err(|f| f.reason)
            })
        };
        match work(|c, id| c.connect(id, None)) {
            Err(Reason::NoCommand) => {
                println!("{id}: its command is not on this computer");
                continue;
            }
            row => {
                let row = row.unwrap();
                assert!(row.app.ours, "{id}");
                let takes_one = ["code", "codex"].contains(&id);
                let plugin = takes_one.then(|| plugins::installed(id)).flatten();
                assert_eq!(row.plugin, plugin, "{id}");
            }
        }
        let entry = d.servers(id)[NAME].clone();
        assert_eq!(entry["command"], d.launcher(), "{id}");
        assert_eq!(entry["env"], serde_json::json!({DB_PATH: d.store}), "{id}");
        if id == "code" {
            // Its command drops the agent_id with the plugin, and takes it back.
            d.set_agent_id(plugins::OURS, Some("a=b \"c\" 日本"));
            work(|c, id| c.disconnect(id)).unwrap();
            assert_eq!(d.agent_id(plugins::OURS), None);
            work(|c, id| c.connect(id, None)).unwrap();
            let kept = d.agent_id(plugins::OURS);
            assert_eq!(kept.as_deref(), Some("a=b \"c\" 日本"));
        }
        let row = work(|c, id| c.disconnect(id)).unwrap();
        assert!(!row.app.ours, "{id}");
        assert_ne!(row.plugin, plugins::installed(id), "{id}");
        if row.plugin.is_some() {
            assert!(d.marketplaces(id).is_empty(), "{id}");
        }
        assert_eq!(d.servers(id).keys().collect::<Vec<_>>(), ["files"], "{id}");
        println!("{id}: connected and disconnected");
    }
}
