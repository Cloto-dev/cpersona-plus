//! Switches of entries of another install, in each AI app's own form of settings.

use super::super::plugin::Plugin;
use super::super::switch::{Plan, Start, Undo, python_named_in};
use super::*;
use crate::provision::Host;
use crate::provision::terminal::program_in;

/// The ending a program has on this system.
const EXE: &str = std::env::consts::EXE_SUFFIX;
const SLASH: &str = std::path::MAIN_SEPARATOR_STR;

/// A setting whose value must not leave the process.
const KEY: &str = "fixture-key-value";

/// One entry beside others, in each form of settings file, with what another writer would
/// spell in another way: spacing, escapes, a number, comments, the order of keys. `{store}`
/// stands for the store's path as a string of that form.
const JSON: &str = r#"{
	"numStartups": 1.10,
  "name": "\u00e9",
	"mcpServers": {
      "files": { "command": "uvx", "args": ["cpersona-notes"], "env": {"TOKEN":"their-token"} },
	  "memory": { "timeout" : 6e1, "args":  [ "cpersona" ] ,
	     "env": {"EMBEDDING_API_KEY": "fixture-key-value", "CPERSONA_DB_PATH": {store},
	             "HTTPS_PROXY": "http://user:fixture-pass@proxy"},
	     "command": "uvx", "type": "stdio" }
	},
	"projects": {}
}
"#;
const TOML: &str = r#"# mine
model = "m"   # the good one

[mcp_servers.files]
command = "uvx"
args = ["cpersona-notes"]

[mcp_servers.memory]
timeout = 6_0 # seconds
args =  [ "cpersona" ]
command = 'uvx'

[mcp_servers.memory.env]
EMBEDDING_API_KEY = "fixture-key-value"
CPERSONA_DB_PATH = {store}
HTTPS_PROXY = "http://user:fixture-pass@proxy"

[tui]
theme = "x"
"#;

/// A desk where uvx is, with a CPersona older than ours.
fn desk(name: &str) -> Desk {
    with_uvx(Desk::new(&format!("switch-{name}")))
}

fn with_uvx(d: Desk) -> Desk {
    d.program("bin/uvx");
    *d.fake.their_version.borrow_mut() = "2.6.7".into();
    d
}

/// The version of CPersona that the command `program` is told to start, asked on this
/// computer as before an entry that starts it is switched.
pub(crate) fn version_told(program: &Path, env: &Env) -> Option<String> {
    let mut d = Desk::new("switch-told");
    d.env = env.to_vec();
    let mut entry = d.theirs(serde_json::json!({}));
    entry["command"] = program.to_str().unwrap().into();
    entry["args"] = serde_json::json!([]);
    d.settings("cursor", serde_json::json!({NAME: entry}));
    let shell = login_shell();
    let plan = d.with_host(&shell, |c| {
        // Of any version, as a newer one than the app's is not asked twice.
        let c = Connector {
            version: "99",
            ..*c
        };
        c.plan("cursor").map_err(|f| f.reason)
    });
    plan.ok().map(|plan| plan.from)
}

impl Desk {
    fn plan(&self, id: &str) -> Result<Plan, Reason> {
        self.with(|c| c.plan(id)).map_err(|f| f.reason)
    }

    fn agree(&self, id: &str, plan: &Plan) -> Result<Row, Reason> {
        self.with(|c| c.switch(id, plan)).map_err(|f| f.reason)
    }

    /// Plans the switch, and agrees to it.
    fn switch(&self, id: &str) -> Result<Row, Reason> {
        self.agree(id, &self.plan(id)?)
    }

    fn undo(&self, id: &str) -> Result<Row, Reason> {
        self.with(|c| c.undo(id)).map_err(|f| f.reason)
    }

    /// Writes [`JSON`] or [`TOML`] as the app's settings, and returns the text.
    fn written(&self, id: &str) -> String {
        let form = if is_toml(id) { TOML } else { JSON };
        let text = form.replace("{store}", &Json::from(self.store.as_str()).to_string());
        self.text(id, &text);
        text
    }

    fn text(&self, id: &str, text: &str) {
        let file = self.file(id);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, text).unwrap();
    }

    pub(super) fn now(&self, id: &str) -> String {
        fs::read_to_string(self.file(id)).unwrap()
    }

    /// An entry of another install that opens the store, with these settings too.
    fn theirs(&self, with: Json) -> Json {
        let mut env = with;
        env[DB_PATH] = self.store.as_str().into();
        uvx(env)
    }
}

fn is_toml(id: &str) -> bool {
    ["codex", "grok"].contains(&id)
}

/// The arguments an entry of ours gives the launcher.
fn args_of_ours(id: &str) -> Json {
    match id {
        "cursor" => serde_json::json!(["stdio"]),
        _ => serde_json::json!([]),
    }
}

/// The launcher's path as text of a settings file of the app `id`.
fn launcher_in(d: &Desk, id: &str) -> String {
    match is_toml(id) {
        // One with a `\\` in it, as on Windows, is written in the quotes that take it so.
        true => toml::Value::from(d.launcher()).to_string(),
        false => Json::from(d.launcher()).to_string(),
    }
}

/// What a command that the Python at `python` runs holds: a script names it in its first
/// line, and a program of Windows has its path among what else it is made of.
fn script(python: &str) -> Vec<u8> {
    match cfg!(windows) {
        true => format!("MZ launcher.exe\0{python}\0PK").into_bytes(),
        false => format!("#!{python}\nimport sys\n").into_bytes(),
    }
}

/// What [`JSON`] or [`TOML`] is once `memory` starts the launcher.
fn after(d: &Desk, id: &str, before: &str) -> String {
    let launcher = launcher_in(d, id);
    let (command, now) = match is_toml(id) {
        true => ("command = 'uvx'", format!("command = {launcher}")),
        false => (
            r#""command": "uvx", "type""#,
            format!(r#""command": {launcher}, "type""#),
        ),
    };
    let args = r#"[ "cpersona" ]"#;
    assert_eq!(
        (
            before.matches(command).count(),
            before.matches(args).count()
        ),
        (1, 1)
    );
    before
        .replace(command, &now)
        .replace(args, &args_of_ours(id).to_string())
}

#[test]
fn a_switch_changes_what_one_entry_starts_and_no_other_byte() {
    for id in ALL {
        let d = desk(&format!("round-{id}"));
        let before = d.written(id);
        let row = d.row(id);
        assert_eq!(row.blocked, Some(Reason::OtherInstall), "{id}");
        assert_eq!((row.switch_blocked, row.undo), (None, None), "{id}");

        let plan = d.plan(id).unwrap();
        let mut keeps = plan.keeps.clone();
        keeps.sort();
        assert_eq!(
            keeps,
            ["EMBEDDING_API_KEY", "HTTPS_PROXY", "timeout"],
            "{id}"
        );
        let wanted = Plan {
            entry: "memory".into(),
            starts: Start::Uvx,
            from: "2.6.7".into(),
            to: OURS.into(),
            store: d.store.clone(),
            keeps: plan.keeps.clone(),
            others: Vec::new(),
        };
        assert_eq!(plan, wanted, "{id}");
        assert_eq!(d.now(id), before, "{id}: a plan changes nothing");
        assert!(d.kept().is_empty(), "{id}");

        let row = d.agree(id, &plan).unwrap();
        assert!(row.app.ours && !row.app.other, "{id}: {row:?}");
        assert_eq!(row, d.row(id));
        assert_eq!((row.blocked, row.undo), (None, Some(Undo::Ready)), "{id}");
        assert_eq!(d.now(id), after(&d, id, &before), "{id}");
        let kept = d.kept();
        assert_eq!(kept.len(), 1, "{id}");
        assert_eq!(kept[0].1, before.as_bytes(), "{id}");
        // It opens the same store, as CPersona+'s own.
        assert_eq!(d.store_to_name(), d.store, "{id}");

        // The AI app's own command is not run, and no value is given to any program.
        for call in d.fake.calls.borrow().iter() {
            let tool = call.program.file_stem().unwrap();
            assert!(tool == "shell" || tool == "uvx", "{id}: {tool:?}");
            let given = format!("{:?} {:?}", call.args, call.env);
            assert!(!given.contains("fixture-"), "{id}: {given}");
        }
    }
}

#[test]
fn undoing_a_switch_gives_the_file_back() {
    for id in ALL {
        let d = desk(&format!("undo-{id}"));
        let before = d.written(id);
        assert_eq!(
            d.undo(id),
            Err(Reason::Changed),
            "{id}: nothing was switched"
        );
        d.switch(id).unwrap();
        let switched = d.now(id);
        let row = d.undo(id).unwrap();
        assert_eq!(d.now(id), before, "{id}");
        assert!(row.app.other && !row.app.ours, "{id}");
        assert_eq!((row.switch_blocked, row.undo), (None, None), "{id}");
        assert!(
            d.kept()
                .iter()
                .any(|(_, bytes)| bytes == switched.as_bytes()),
            "{id}: a copy is kept before every change"
        );
        // And again: the last switch is the one that is undone.
        d.switch(id).unwrap();
        assert_eq!(d.row(id).undo, Some(Undo::Ready), "{id}");
        assert!(d.undo(id).is_ok());
        assert_eq!(d.now(id), before, "{id}");
    }
}

/// An earlier build switched Cursor's entry to one without arguments, by which Cursor starts
/// nothing. Connecting puts it right, and the switch can be undone as any other.
#[test]
fn an_entry_an_earlier_build_switched_for_cursor_is_put_right_and_can_be_put_back() {
    for with_arguments in [true, false] {
        let mut d = desk("switched-earlier");
        let link = d.program("theirs/cpersona");
        let python = whole(r"\venv\python.exe").replace('\\', SLASH);
        fs::write(&link, script(&python)).unwrap();
        let mut before = d.theirs(serde_json::json!({"EMBEDDING_API_KEY": KEY}));
        if !with_arguments {
            before["command"] = link.to_str().unwrap().into();
            before.as_object_mut().unwrap().remove("args");
        }
        d.settings("cursor", serde_json::json!({"memory": before}));
        let before = d.now("cursor");
        d.switch("cursor").unwrap();
        let switched = d.now("cursor");
        assert_eq!(switched.matches("stdio").count(), 1);
        // As that build left the file.
        let earlier = match with_arguments {
            true => switched.replace(r#"["stdio"]"#, "[]"),
            false => switched.replace(r#", "args": ["stdio"]"#, ""),
        };
        assert_ne!(earlier, switched);
        d.text("cursor", &earlier);
        let row = d.row("cursor");
        assert!(!row.app.ours && row.blocked.is_none(), "{row:?}");

        // Whatever else the setup would say of an entry that is new.
        d.noted = vec![note(&d.store, Some(true))];
        let row = d.connect("cursor").unwrap();
        assert_eq!((row.app.ours, row.undo), (true, Some(Undo::Ready)));
        assert_eq!(d.now("cursor"), switched);
        assert!(d.undo("cursor").unwrap().app.other);
        assert_eq!(d.now("cursor"), before);
    }
}

/// As for connecting: the row would say that the user's own app is connected.
#[test]
fn an_entry_is_not_switched_where_a_terminal_has_the_app_read_elsewhere() {
    let d = desk("switch-elsewhere");
    let before = d.written("codex");
    let plan = d.plan("codex").unwrap();
    let moved = d.root.join("moved").to_str().unwrap().to_owned();
    *d.fake.folders.borrow_mut() = vec![("CODEX_HOME", moved)];
    assert_eq!(d.agree("codex", &plan), Err(Reason::Unsupported));
    assert_eq!(d.now("codex"), before);
    d.fake.folders.borrow_mut().clear();
    assert!(d.agree("codex", &plan).unwrap().app.ours);
}

#[test]
fn a_switch_is_not_undone_once_anything_in_the_file_changed() {
    for id in ALL {
        let d = desk(&format!("undo-changed-{id}"));
        d.written(id);
        d.switch(id).unwrap();
        // Far from the entry, by one byte.
        let changed = d.now(id) + "\n";
        d.text(id, &changed);
        assert_eq!(d.row(id).undo, Some(Undo::Changed), "{id}");
        assert_eq!(d.undo(id), Err(Reason::Changed), "{id}");
        assert_eq!(d.now(id), changed, "{id}");
        // Nor when a copy was kept since.
        assert_eq!(d.kept().len(), 2, "{id}");
        assert_eq!(d.row(id).undo, Some(Undo::Changed), "{id}");
        // What is there can still be disconnected.
        assert!(!d.disconnect(id).unwrap().app.ours, "{id}");
        assert_eq!(d.row(id).undo, None, "{id}");

        let d = desk(&format!("undo-broken-{id}"));
        d.written(id);
        d.switch(id).unwrap();
        d.text(id, "{");
        assert_eq!(d.undo(id), Err(Reason::Unreadable), "{id}");
        assert_eq!(d.now(id), "{", "{id}");
    }
}

#[test]
fn only_an_entry_that_was_switched_is_said_to_have_been() {
    for id in ALL {
        let d = desk(&format!("undo-only-{id}"));
        d.settings(
            id,
            serde_json::json!({NAME: d.theirs(serde_json::json!({}))}),
        );
        d.switch(id).unwrap();
        d.disconnect(id).unwrap();
        // The entry CPersona+ adds has the same name, and the copies still hold the switch.
        assert!(d.connect(id).unwrap().app.ours, "{id}");
        assert_eq!(d.row(id).undo, None, "{id}");
        assert_eq!(d.undo(id), Err(Reason::Changed), "{id}");
        assert!(d.row(id).app.ours, "{id}");

        // One the user had start the launcher, in place of a program that is no CPersona.
        let d = desk(&format!("undo-by-hand-{id}"));
        d.settings(id, serde_json::json!({"notes": {"command": "npx"}}));
        d.connect(id).unwrap();
        let ours = d.ours();
        with_servers(&d.file(id), |all| {
            all.clear();
            all.insert("notes".into(), ours);
        });
        assert_eq!(d.row(id).undo, None, "{id}");
    }
}

#[test]
fn a_row_says_that_connecting_leaves_a_store_with_other_settings_for_a_new_one() {
    for id in ALL {
        let mut d = desk(&format!("new-store-{id}"));
        d.store = d.write("theirs.db", "").to_str().unwrap().into();
        let theirs = d.theirs(serde_json::json!({"EMBEDDING_MODE": "http"}));
        d.settings(id, serde_json::json!({NAME: theirs}));
        d.noted = vec![note(&d.store, Some(true))];
        assert!(!d.row(id).new_store, "{id}: it is blocked");
        assert!(!d.switch(id).unwrap().new_store, "{id}: it is connected");
        d.disconnect(id).unwrap();
        // Its service has stopped and no app names it any more.
        d.store = d.store_to_name();
        let row = d.row(id);
        assert!(row.blocked.is_none() && row.new_store, "{id}: {row:?}");

        // The new one is there already, or was given to the app.
        let new = d.store.clone();
        fs::create_dir_all(Path::new(&new).parent().unwrap()).unwrap();
        fs::write(&new, "").unwrap();
        assert!(!d.row(id).new_store, "{id}");
        fs::remove_file(&new).unwrap();
        assert!(!d.connect(id).unwrap().new_store, "{id}");
        d.disconnect(id).unwrap();
        // The one with other settings is gone too, or none is noted with any.
        let noted = std::mem::take(&mut d.noted);
        for (path, configured) in [
            ("/gone.db", Some(true)),
            (&*noted[0].path, Some(false)),
            (&*noted[0].path, None),
        ] {
            d.noted = vec![note(path, configured)];
            assert!(!d.row(id).new_store, "{id}: {path} {configured:?}");
        }
        d.noted = noted;
        assert!(d.row(id).new_store, "{id}");
        // The user chose the new one, and the row gives another reason for it.
        d.chosen = Some(new_one(&d.store));
        assert!(!d.row(id).new_store, "{id}");
        d.chosen = None;
    }
    // Someone who never used CPersona.
    let d = Desk::new("new-store-first");
    for id in ALL {
        let row = d.row(id);
        assert!(row.blocked.is_none() && !row.new_store, "{id}");
    }
}

#[test]
fn an_entry_added_after_the_settings_file_was_deleted_was_not_switched() {
    for id in ALL {
        let d = desk(&format!("undo-anew-{id}"));
        let theirs = d.theirs(serde_json::json!({"EMBEDDING_API_KEY": KEY}));
        d.settings(id, serde_json::json!({NAME: theirs}));
        d.switch(id).unwrap();
        // Another server that was added since leaves the entry a switched one.
        d.settings(id, serde_json::json!({"more": {"command": "npx"}}));
        assert_eq!(d.row(id).undo, Some(Undo::Changed), "{id}");

        fs::remove_file(d.file(id)).unwrap();
        let row = d.connect(id).unwrap();
        assert!(row.app.ours, "{id}");
        // The copy of the switch is still there, of an entry of the same name.
        assert!(!d.kept().is_empty(), "{id}");
        assert_eq!(row.undo, None, "{id}");
        assert_eq!(d.undo(id), Err(Reason::Changed), "{id}");
    }
}

#[test]
fn a_switch_is_not_undone_while_the_plugin_that_goes_with_it_is_there() {
    for id in ["code", "codex"] {
        let d = with_uvx(Desk::with_package(&format!("switch-plugin-{id}")));
        d.written(id);
        d.switch(id).unwrap();
        assert_eq!(d.row(id).undo, Some(Undo::Ready), "{id}");
        let connected = d
            .with(|c| c.connect(id, Some(Plugin::Absent), None))
            .unwrap();
        assert!(matches!(
            connected.plugin,
            Some(Plugin::Installed | Plugin::Unapproved)
        ));
        let now = d.now(id);
        assert_eq!(connected.undo, Some(Undo::Changed), "{id}");
        assert_eq!(d.undo(id), Err(Reason::Changed), "{id}");
        assert_eq!(d.now(id), now, "{id}: nothing is written");
    }
}

#[test]
fn a_switch_is_not_undone_while_the_plugin_settings_cannot_be_read() {
    let d = with_uvx(Desk::with_package("switch-plugin-unreadable"));
    let before = d.written("code");
    d.switch("code").unwrap();
    d.with(|c| c.connect("code", Some(Plugin::Absent), None))
        .unwrap();
    let plugins = d.places.home.join(".claude/settings.json");
    let readable = fs::read_to_string(&plugins).unwrap();
    let switched = d.now("code");
    fs::write(&plugins, format!("// mine\n{readable}")).unwrap();
    let row = d.row("code");
    assert_eq!((row.plugin, row.undo), (None, Some(Undo::Changed)));
    assert_eq!(d.undo("code"), Err(Reason::Changed));
    assert_eq!(d.now("code"), switched, "nothing is written");
    // A file that is not there holds no plugin.
    fs::remove_file(&plugins).unwrap();
    assert_eq!(d.row("code").undo, Some(Undo::Ready));
    assert!(d.undo("code").is_ok());
    assert_eq!(d.now("code"), before);
}

#[test]
fn a_switch_is_undone_only_where_the_places_were_confirmed() {
    let mut d = desk("undo-unconfirmed");
    d.written("cursor");
    d.switch("cursor").unwrap();
    d.places.confirmed = false;
    let switched = d.now("cursor");
    assert_eq!(d.undo("cursor"), Err(Reason::Unsupported));
    assert_eq!(d.now("cursor"), switched);
}

/// The row says why, neither the plan nor the switch is made, and nothing is touched.
fn stays(d: &Desk, id: &str, reason: Reason) {
    let before = fs::read(d.file(id)).ok();
    let copies = d.kept().len();
    let row = d.row(id);
    let said = match row.blocked {
        Some(Reason::OtherInstall) => row.switch_blocked,
        other => other,
    };
    assert_eq!(said, Some(reason), "{id}");
    assert!(d.fake.calls.borrow().is_empty(), "{id}: a row runs nothing");
    assert_eq!(d.plan(id), Err(reason), "{id}");
    let plan = Plan {
        entry: "memory".into(),
        starts: Start::Uvx,
        from: "2.6.7".into(),
        to: OURS.into(),
        store: d.store.clone(),
        keeps: Vec::new(),
        others: Vec::new(),
    };
    assert_eq!(d.agree(id, &plan), Err(reason), "{id}");
    assert_eq!(fs::read(d.file(id)).ok(), before, "{id}");
    assert_eq!(d.kept().len(), copies, "{id}");
    assert!(d.fake.calls.borrow().is_empty(), "{id}: nothing is asked");
}

#[test]
fn an_entry_that_is_not_this_computers_or_does_not_tell_all_is_not_switched() {
    let relay = ["-m", "cpersona.proxy_stdio"];
    for id in ALL {
        let d = desk(&format!("not-told-{id}"));
        let env = |name: &str, value: &str| {
            let mut entry = d.theirs(serde_json::json!({}));
            entry["env"][name] = value.into();
            entry
        };
        let started = |command: &str, args: &[&str]| {
            let mut entry = d.theirs(serde_json::json!({}));
            entry["command"] = command.into();
            entry["args"] = args.to_vec().into();
            entry
        };
        let with = |member: &str, value: Json| {
            let mut entry = d.theirs(serde_json::json!({}));
            entry[member] = value;
            entry
        };
        let url = serde_json::json!({"url": "https://memory.example/mcp"});
        for (entry, reason) in [
            (url, Reason::Remote),
            (started("python3", &relay), Reason::Remote),
            (
                env("CPERSONA_REMOTE_URL", "https://memory.example/mcp"),
                Reason::Remote,
            ),
            (started("ssh", &["host", "cpersona"]), Reason::NotTold),
            (started("docker", &["run", "cpersona"]), Reason::NotTold),
            (
                started(&whole("/bin/sh"), &["-c", "cpersona"]),
                Reason::NotTold,
            ),
            (
                started(&whole("/home/x/start-memory"), &[]),
                Reason::NotTold,
            ),
            (started("uvx", &["a-wrapper", "cpersona"]), Reason::NotTold),
            (started("uvx", &["cpersona", "--more"]), Reason::NotTold),
            (uvx(serde_json::json!({})), Reason::NotTold),
            (env(DB_PATH, "data/cpersona.db"), Reason::NotTold),
            (env(DB_PATH, "~/memory.db"), Reason::NotTold),
            (env("CPERSONA_ACL_FILE", "acl.json"), Reason::NotTold),
            (with("envFile", ".env".into()), Reason::NotTold),
            (env("UV_ENV_FILE", ".env"), Reason::NotTold),
            (env("EMBEDDING_API_KEY", "${MY_KEY}"), Reason::NotTold),
            (env("EMBEDDING_API_KEY", "k-${env:MY_KEY}"), Reason::NotTold),
            (with("enabled", false.into()), Reason::TurnedOff),
            (with("disabled", true.into()), Reason::TurnedOff),
            (
                with("env_vars", vec!["EMBEDDING_API_KEY"].into()),
                Reason::NotTold,
            ),
        ] {
            let _ = fs::remove_file(d.file(id));
            d.settings(id, serde_json::json!({NAME: entry}));
            stays(&d, id, reason);
        }
        // Near them, and told: an address that is not set, and settings that name a file
        // wherever CPersona is started.
        for entry in [
            env("CPERSONA_REMOTE_URL", ""),
            env("CPERSONA_ACL_FILE", "~/acl.json"),
            env("CPERSONA_ACL_FILE", &whole("/etc/acl.json")),
            env("CPERSONA_ACL_FILE", ""),
            env("NOT_CPERSONAS_FILE", "relative.json"),
            with("startup_timeout_sec", 5.into()),
            with("enabled", true.into()),
            with("disabled", false.into()),
            env("UV_ENV_FILE", ""),
        ] {
            let _ = fs::remove_file(d.file(id));
            d.settings(id, serde_json::json!({NAME: entry}));
            assert_eq!(d.row(id).switch_blocked, None, "{id}: {entry}");
            assert!(d.switch(id).unwrap().app.ours, "{id}: {entry}");
            let mut wanted = entry;
            wanted["command"] = d.launcher().into();
            wanted["args"] = args_of_ours(id);
            assert_eq!(d.servers(id)[NAME], wanted, "{id}");
        }
    }
}

#[test]
fn an_entry_only_a_folder_or_another_app_holds_is_not_switched() {
    let d = desk("folder-only");
    let folder = d.root.join("work");
    let theirs = serde_json::json!({NAME: d.theirs(serde_json::json!({}))});
    let local = serde_json::json!({"projects": {folder.to_str().unwrap(): {"mcpServers": theirs}}});
    d.text("code", &local.to_string());
    stays(&d, "code", Reason::FolderOnly);
    let listed = serde_json::json!({"projects": {folder.to_str().unwrap(): {}}});
    d.text("code", &listed.to_string());
    d.write(
        "work/.mcp.json",
        &serde_json::json!({"mcpServers": theirs}).to_string(),
    );
    stays(&d, "code", Reason::FolderOnly);
    // Grok Build starts Claude Code's servers too, and has nothing of its own to switch.
    let d = desk("lent");
    d.settings(
        "code",
        serde_json::json!({NAME: d.theirs(serde_json::json!({}))}),
    );
    stays(&d, "grok", Reason::OtherInstall);
    assert_eq!(d.row("code").switch_blocked, None);
}

#[test]
fn what_keeps_an_app_from_being_connected_keeps_it_from_a_switch() {
    for id in ALL {
        let mut d = desk(&format!("as-connecting-{id}"));
        let all = d.written(id);
        d.text(id, &all[..all.len() / 2]);
        stays(&d, id, Reason::Unreadable);
        d.text(id, &all);
        d.set_up = false;
        stays(&d, id, Reason::NotSetUp);
        d.places.confirmed = false;
        stays(&d, id, Reason::Unsupported);
        d.places.confirmed = true;
        // Nothing of another install is there: the row offers to connect.
        d.set_up = true;
        d.settings(id, serde_json::json!({}));
        with_servers(&d.file(id), |all| all.retain(|name, _| name == "files"));
        assert_eq!(d.plan(id), Err(Reason::Changed), "{id}");
    }
    // What the setup does not change is told before it.
    let mut d = desk("setup-last");
    d.set_up = false;
    d.settings(
        "cursor",
        serde_json::json!({NAME: uvx(serde_json::json!({}))}),
    );
    stays(&d, "cursor", Reason::NotTold);
}

#[test]
fn the_clients_of_a_store_have_to_give_the_settings_the_entry_gives() {
    let key =
        |value: &str| serde_json::json!({"EMBEDDING_MODE": "api", "EMBEDDING_API_KEY": value});
    let none = || serde_json::json!({});
    for id in ALL {
        let other = beside(id);
        for (n, (mine, theirs, alike)) in [
            (none(), none(), true),
            (key(KEY), key(KEY), true),
            (key(KEY), key("another-key"), false),
            (key(KEY), none(), false),
            (none(), key(KEY), false),
            // What describes a connection, or is not set, is no setting of the store.
            (
                none(),
                serde_json::json!({"CPERSONA_TOOL_SURFACE": "full"}),
                true,
            ),
            (none(), serde_json::json!({"EMBEDDING_MODE": ""}), true),
            (none(), serde_json::json!({"TOKEN": "x"}), true),
            // One file, named in two ways.
            (
                serde_json::json!({"CPERSONA_ACL_FILE": whole("/etc/./x/../acl.json")}),
                serde_json::json!({"CPERSONA_ACL_FILE": whole("/etc//acl.json")}),
                true,
            ),
            (
                serde_json::json!({"CPERSONA_ACL_FILE": whole("/etc/acl.json")}),
                serde_json::json!({"CPERSONA_ACL_FILE": whole("/etc/acl2.json")}),
                false,
            ),
            (
                serde_json::json!({"CPERSONA_DOCS_DIR": whole("/etc/./x/../docs")}),
                serde_json::json!({"CPERSONA_DOCS_DIR": whole("/etc//docs")}),
                true,
            ),
        ]
        .into_iter()
        .enumerate()
        {
            let d = desk(&format!("alike-{id}-{n}"));
            d.settings(id, serde_json::json!({"memory": d.theirs(mine.clone())}));
            // Whether the other one is of another install or CPersona+'s own.
            let mut ours = d.theirs(theirs.clone());
            ours["command"] = d.launcher().into();
            ours["args"] = Json::Array(Vec::new());
            for theirs in [d.theirs(theirs), ours] {
                d.settings(other, serde_json::json!({"memory": theirs}));
                if alike {
                    assert_eq!(d.row(id).switch_blocked, None, "{id} {n}");
                } else {
                    stays(&d, id, Reason::StoreSettings);
                }
            }
            if alike {
                assert!(d.switch(id).unwrap().app.ours, "{id} {n}");
            }
            // Another store's clients are in nobody's way.
            let d = desk(&format!("apart-{id}-{n}"));
            d.settings(id, serde_json::json!({"memory": d.theirs(mine)}));
            let mut env = key("another-key");
            env[DB_PATH] = whole("/another.db").into();
            d.settings(other, serde_json::json!({"memory": uvx(env)}));
            assert_eq!(d.row(id).switch_blocked, None, "{id} {n}");
        }
        // One whose settings are not all told is not known to give the same.
        let d = desk(&format!("other-not-told-{id}"));
        d.settings(id, serde_json::json!({"memory": d.theirs(none())}));
        let mut theirs = d.theirs(none());
        theirs["envFile"] = ".env".into();
        d.settings(other, serde_json::json!({"memory": theirs}));
        stays(&d, id, Reason::NotTold);
        // One that is turned off can be turned on, so it has to give the same too.
        for (member, value) in [("enabled", false), ("disabled", true)] {
            let d = desk(&format!("other-{member}-{id}"));
            d.settings(id, serde_json::json!({"memory": d.theirs(none())}));
            let off = |with: Json| {
                let mut theirs = d.theirs(with);
                theirs[member] = value.into();
                d.settings(other, serde_json::json!({"memory": theirs}));
            };
            off(key(KEY));
            stays(&d, id, Reason::StoreSettings);
            off(none());
            assert_eq!(d.row(id).switch_blocked, None, "{id} {member}");
        }
    }
    // A folder's entry is a client too, though it cannot be switched itself.
    let d = desk("folder-client");
    let folder = d.root.join("work");
    let in_folder = |with: Json| {
        let servers = serde_json::json!({"memory": d.theirs(with)});
        let project = serde_json::json!({folder.to_str().unwrap(): {"mcpServers": servers}});
        d.text(
            "code",
            &serde_json::json!({"projects": project}).to_string(),
        );
    };
    d.settings("codex", serde_json::json!({"memory": d.theirs(key(KEY))}));
    in_folder(none());
    stays(&d, "codex", Reason::StoreSettings);
    in_folder(key(KEY));
    assert_eq!(d.row("codex").switch_blocked, None);
}

/// Another app than this one, which Grok Build takes no servers from.
fn beside(id: &str) -> &'static str {
    if id == "codex" { "desktop" } else { "codex" }
}

#[test]
fn a_client_that_does_not_tell_all_keeps_the_others_of_its_store_from_a_switch() {
    // `id` holds that client, in its own form of settings.
    for id in ALL {
        let d = desk(&format!("untold-{id}"));
        let other = beside(id);
        let mine = serde_json::json!({"memory": d.theirs(serde_json::json!({}))});
        d.settings(other, mine.clone());
        let started = |command: &str, args: &[&str], store: &str| {
            serde_json::json!({
                "command": command, "args": args, "env": {DB_PATH: store},
            })
        };
        let gives = |name: &str, value: Json, store: &str| {
            let mut entry = started("uvx", &["cpersona"], store);
            entry["env"][name] = value;
            entry
        };
        let untold = |store: &str| {
            let key = "EMBEDDING_API_KEY=$(op read x) exec uvx cpersona";
            let line = format!("CPERSONA_DB_PATH='{store}' {key}");
            let set = format!("CPERSONA_DB_PATH={store}");
            let mut member = started("uvx", &["cpersona"], store);
            member["envFile"] = "/x.env".into();
            [
                started("/bin/sh", &["-c", key], store),
                started("/home/someone/start-memory", &[], store),
                started("docker", &["run", "-e", DB_PATH, "memory"], store),
                started("uvx", &["--env-file", "/x.env", "cpersona"], store),
                started("uvx", &["a-wrapper", "cpersona"], store),
                gives("EMBEDDING_DIMENSIONS", 384.into(), store),
                gives("UV_ENV_FILE", "/x.env".into(), store),
                member,
                // The store is told to the shell alone.
                serde_json::json!({"command": "/bin/sh", "args": ["-c", line]}),
                serde_json::json!({"command": "env", "args": [set, "uvx", "cpersona"]}),
            ]
        };
        for (here, there) in untold(&d.store)
            .into_iter()
            .zip(untold(&whole("/another.db")))
        {
            let _ = fs::remove_file(d.file(id));
            // Under a name that does not say it is CPersona.
            d.settings(id, serde_json::json!({"notes": here}));
            stays(&d, other, Reason::NotTold);
            d.settings(id, serde_json::json!({"notes": there}));
            assert_eq!(d.row(other).switch_blocked, None, "{id}: {there}");
        }
        // What opens no store here, whatever path it is given.
        let mut url = serde_json::json!({"url": "https://memory.example/mcp"});
        url["env"] = serde_json::json!({DB_PATH: d.store});
        let relay = started("python3", &["-m", "cpersona.proxy_stdio"], &d.store);
        for entry in [url, relay] {
            d.settings(id, serde_json::json!({"notes": entry}));
            assert_eq!(d.row(other).switch_blocked, None, "{id}: {entry}");
        }
        // One no launcher of ours is known to start alike is compared under any name.
        let _ = fs::remove_file(d.file(id));
        let checkout = whole("/src/cpersona");
        let uv = ["--directory", &checkout, "run", "server.py"];
        d.settings(
            id,
            serde_json::json!({"notes": started("uv", &uv, &d.store)}),
        );
        assert_eq!(d.row(other).switch_blocked, None, "{id}");
        let mut keyed = started("uv", &uv, &d.store);
        keyed["env"]["EMBEDDING_API_KEY"] = KEY.into();
        d.settings(id, serde_json::json!({"notes": keyed}));
        stays(&d, other, Reason::StoreSettings);
        // A file that cannot be read, when it names a store.
        let all = d.written(id);
        d.text(id, &format!("{all}\n<<<<<<< mine"));
        stays(&d, other, Reason::NotTold);
        d.text(id, &format!("{}\n<<<<<<<", all.replace(DB_PATH, "OTHER")));
        assert_eq!(d.row(other).switch_blocked, None, "{id}");
    }
}

/// The record of a service of the store: its version, and settings as CPersona 2.7.0b1's
/// own `settings_digest` hashes them.
pub fn serving(d: &Desk, version: &str, settings: &[(&str, &str)]) -> Record {
    let settings: serde_json::Map<_, _> = settings
        .iter()
        .map(|(name, hash)| (name.to_string(), (*hash).into()))
        .collect();
    serde_json::from_value(serde_json::json!({
        "store": d.store, "port": 1, "token": "fixture-token-value", "proof": 1,
        "version": version, "salt": "fixture-salt", "settings": settings,
    }))
    .unwrap()
}

#[test]
fn the_stores_service_has_to_have_the_settings_the_entry_gives() {
    // "fixture-key" under "fixture-salt".
    let hashed = ("EMBEDDING_API_KEY", "a5783145529474f8");
    let key = serde_json::json!({"EMBEDDING_API_KEY": "fixture-key"});
    for id in ALL {
        let mut d = desk(&format!("service-{id}"));
        d.settings(id, serde_json::json!({"memory": d.theirs(key.clone())}));
        // The service the entry itself started, though the app is older.
        d.running = vec![serving(&d, "2.7.0a2", &[(DB_PATH, "0"), hashed])];
        assert_eq!(d.row(id).switch_blocked, None, "{id}");
        for other in [
            vec![(DB_PATH, "0")],
            vec![("EMBEDDING_API_KEY", "0123456789abcdef")],
            vec![hashed, ("EMBEDDING_MODE", "0123456789abcdef")],
        ] {
            d.running = vec![serving(&d, "2.7.0a2", &other)];
            stays(&d, id, Reason::StoreSettings);
        }
        // None runs: what the last one had, as CPersona noted it.
        d.running.clear();
        let noted = |settings: Json| Noted {
            settings: Settings::given(Some(&settings)),
            ..note(&d.store, None)
        };
        let alike =
            noted(serde_json::json!({DB_PATH: d.store, "EMBEDDING_API_KEY": "fixture-key"}));
        let another = noted(serde_json::json!({"EMBEDDING_API_KEY": "another-key"}));
        let nothing = noted(serde_json::json!({DB_PATH: d.store}));
        d.noted = vec![alike];
        assert_eq!(d.row(id).switch_blocked, None, "{id}");
        for last in [another, nothing] {
            d.noted = vec![last];
            stays(&d, id, Reason::StoreSettingsLast);
        }
        d.noted = vec![note(&d.store, None)];
        assert!(d.switch(id).unwrap().app.ours, "{id}");
    }
}

#[test]
fn a_store_a_newer_cpersona_opens_is_not_taken_over() {
    for id in ALL {
        let mut d = desk(&format!("version-{id}"));
        let theirs = d.theirs(serde_json::json!({}));
        let pinned = |requirement: &str| {
            let mut entry = theirs.clone();
            entry["args"] = vec![requirement].into();
            serde_json::json!({"memory": entry})
        };
        for newer in ["cpersona@2.7.0", "cpersona==2.7.0b2", "cpersona[x]==2.8"] {
            d.settings(id, pinned(newer));
            stays(&d, id, Reason::Newer);
        }
        for (requirement, version) in [
            ("cpersona@2.7.0b1", "2.7.0b1"),
            ("cpersona==2.6.10", "2.6.10"),
            ("cpersona[x] == 2.7.0a2", "2.7.0a2"),
        ] {
            d.settings(id, pinned(requirement));
            assert_eq!(d.plan(id).unwrap().from, version, "{id}");
            assert!(d.fake.calls.borrow().is_empty(), "{id}: it is told already");
        }
        // Another app starts a newer one on the same store.
        let other = beside(id);
        d.settings(other, pinned("cpersona@2.9.0"));
        stays(&d, id, Reason::Newer);
        fs::remove_file(d.file(other)).unwrap();
        assert_eq!(d.row(id).switch_blocked, None, "{id}");

        // Or it runs now, whoever started it. One whose version cannot be read may be.
        for (version, may) in [("2.7.0b1", true), ("2.7.0b2", false), ("next", false)] {
            d.running = vec![serving(&d, version, &[(DB_PATH, "0")])];
            match may {
                true => assert_eq!(d.row(id).switch_blocked, None, "{id}"),
                false => stays(&d, id, Reason::Newer),
            }
        }
        // The entry does not name its version, so the install is asked.
        d.running.clear();
        d.settings(id, pinned("cpersona"));
        let before = d.now(id);
        for (says, wanted) in [
            ("2.7.0b2", Err(Reason::Newer)),
            ("2.10.0", Err(Reason::Newer)),
            ("", Err(Reason::Unversioned)),
            ("Python 3.13", Err(Reason::Unversioned)),
            ("2.7.0b1", Ok("2.7.0b1".to_owned())),
        ] {
            *d.fake.their_version.borrow_mut() = says.into();
            assert_eq!(d.plan(id).map(|p| p.from), wanted, "{id}: {says}");
            assert_eq!(d.now(id), before, "{id}");
        }
        // One that was stopped, or failed, after it said a version.
        d.fake.behaves.set(Behaves::Fails);
        assert_eq!(d.plan(id), Err(Reason::Unversioned), "{id}");
        assert!(d.kept().is_empty(), "{id}");
    }
}

#[test]
fn the_install_is_asked_as_the_ai_app_starts_it() {
    let d = desk("asked");
    let python_of = |folder: &Path| {
        let own = match cfg!(windows) {
            true => ".venv/Scripts/python.exe",
            false => ".venv/bin/python",
        };
        folder.join(own).to_str().unwrap().to_owned()
    };
    let pip = d.root.join(format!("venv/bin/python{EXE}"));
    let command = d.program("bin/cpersona");
    fs::write(&command, script(pip.to_str().unwrap())).unwrap();
    d.program("bin/python3");
    d.program("theirs/uvx");
    let (src, proj) = (d.root.join("src"), d.root.join("proj"));
    // As CPersona+ spells it to the checkout's Python.
    let checkout = src.join("cpersona");
    let server = checkout.join("server.py");
    let own = &*python_of(&proj);
    let venv = &*python_of(&checkout);
    let own_from_src = &*python_of(&src.join("../proj"));
    let (server, checkout) = (server.to_str().unwrap(), checkout.to_str().unwrap());
    let (src, proj) = (src.to_str().unwrap(), proj.to_str().unwrap());
    let (pip, script) = (pip.to_str().unwrap(), command.to_str().unwrap());
    let bin = |tool: &str| {
        let program = d.root.join("bin").join(format!("{tool}{EXE}"));
        program.to_str().unwrap().to_owned()
    };
    let (uvx, python) = (&*bin("uvx"), &*bin("python3"));
    let (uv, own_uvx) = (&*whole("/opt/uv"), &*whole("/opt/uvx"));
    let newer = &*whole("/v/bin/python3.13");
    let from = ["--offline", "--from", "cpersona", "python"];

    // The command and arguments of an entry, how the plan names it, and what is run: the
    // program, its arguments before the question, and after it.
    type Case<'a> = (
        &'a str,
        &'a [&'a str],
        Start,
        &'a str,
        &'a [&'a str],
        &'a [&'a str],
    );
    let cases: [Case; 20] = [
        ("uvx", &["cpersona"], Start::Uvx, uvx, &from, &[]),
        ("uvx", &["cpersona@latest"], Start::Uvx, uvx, &from, &[]),
        (
            own_uvx,
            &["-q", "--python", "3.12", "--from=cpersona>=2.6", "cpersona"],
            Start::Uvx,
            own_uvx,
            &[
                "--offline",
                "-q",
                "--python",
                "3.12",
                "--from=cpersona>=2.6",
                "python",
            ],
            &[],
        ),
        (
            uv,
            &["tool", "run", "cpersona"],
            Start::Uvx,
            uv,
            &["tool", "run", "--offline", "--from", "cpersona", "python"],
            &[],
        ),
        ("cpersona", &[], Start::Command, pip, &[], &[]),
        (script, &[], Start::Command, pip, &[], &[]),
        (
            "python3",
            &["-m", "cpersona"],
            Start::Python,
            python,
            &[],
            &[],
        ),
        (
            newer,
            &["-u", "-X", "utf8", "-m", "cpersona"],
            Start::Python,
            newer,
            &["-u", "-X", "utf8"],
            &[],
        ),
        (
            "python3",
            &[server],
            Start::Checkout,
            python,
            &[],
            &[checkout],
        ),
        (
            uv,
            &["run", "--directory", proj, "cpersona"],
            Start::Uv,
            own,
            &[],
            &[],
        ),
        (
            uv,
            &["run", "--project", proj, "python", "-m", "cpersona"],
            Start::Uv,
            own,
            &[],
            &[],
        ),
        (
            uv,
            &["run", "--directory", proj, server],
            Start::Uv,
            own,
            &[],
            &[checkout],
        ),
        (
            uv,
            &["run", "--directory", proj, "python", "-u", server],
            Start::Uv,
            own,
            &[],
            &[checkout],
        ),
        // The options of uv itself, before what it is to do.
        (
            uv,
            &["--directory", checkout, "run", "server.py"],
            Start::Uv,
            venv,
            &[],
            &[checkout],
        ),
        (
            uv,
            &["run", "--directory", checkout, "python", "./server.py"],
            Start::Uv,
            venv,
            &[],
            &[checkout],
        ),
        (
            uv,
            &["-q", "--project", proj, "run", "cpersona"],
            Start::Uv,
            own,
            &[],
            &[],
        ),
        // The project's folder is relative to the one uv changes to.
        (
            uv,
            &[
                "--directory",
                src,
                "run",
                "--project",
                "../proj",
                "cpersona/server.py",
            ],
            Start::Uv,
            own_from_src,
            &[],
            &[checkout],
        ),
        (
            uv,
            &["--offline", "tool", "run", "cpersona"],
            Start::Uvx,
            uv,
            &[
                "--offline",
                "tool",
                "run",
                "--offline",
                "--from",
                "cpersona",
                "python",
            ],
            &[],
        ),
        // uvx takes that option once.
        (
            "uvx",
            &["--offline", "cpersona"],
            Start::Uvx,
            uvx,
            &from,
            &[],
        ),
        (
            "uvx",
            &["-q", "--offline", "--from", "cpersona", "cpersona"],
            Start::Uvx,
            uvx,
            &["--offline", "-q", "--from", "cpersona", "python"],
            &[],
        ),
    ];
    for (command, args, starts, program, before, after) in cases {
        let entry = serde_json::json!({"command": command, "args": args, "env": {
            DB_PATH: d.store, "EMBEDDING_API_KEY": KEY, "TOKEN": "fixture-token-value",
            "UV_CACHE_DIR": "/cache", "PYTHONPATH": "/lib",
        }});
        // A `server.py` alone does not say whose it is, so the entry's name has to.
        with_servers(&d.file("cursor"), |all| all.clear());
        d.settings("cursor", serde_json::json!({NAME: entry}));
        d.fake.calls.borrow_mut().clear();
        let plan = d.plan("cursor").unwrap();
        assert_eq!(
            (plan.starts, plan.from.as_str()),
            (starts, "2.6.7"),
            "{entry}"
        );
        let calls = d.commands();
        assert_eq!(calls.len(), 1, "{entry}");
        assert_eq!(calls[0].program, Path::new(program), "{entry}");
        assert!(calls[0].limit.is_some(), "one that hangs is stopped");
        let said = words(&calls[0]);
        let question = said.iter().position(|a| *a == "-c").unwrap();
        assert_eq!(
            (&said[..question - 1], said[question - 1]),
            (before, "-B"),
            "{entry}"
        );
        assert_eq!(&said[question + 2..], after, "{entry}");
        // The settings that tell uv and Python where to look, and none of the others.
        let mut names: Vec<_> = calls[0]
            .env
            .iter()
            .map(|(n, _)| n.to_str().unwrap())
            .collect();
        names.sort();
        names.retain(|name| *name != "USERPROFILE");
        assert_eq!(
            names,
            ["HOME", "PATH", "PYTHONPATH", "UV_CACHE_DIR"],
            "{entry}"
        );
        let given = format!("{:?}{:?}", calls[0].args, calls[0].env);
        assert!(!given.contains("fixture-"), "{given}");
    }

    // An entry that sets PATH has its program looked for there.
    let mut entry = d.theirs(serde_json::json!({}));
    entry["env"]["PATH"] = d.root.join("theirs").to_str().unwrap().into();
    d.settings("cursor", serde_json::json!({NAME: entry}));
    d.fake.calls.borrow_mut().clear();
    d.plan("cursor").unwrap();
    let theirs = d.root.join(format!("theirs/uvx{EXE}"));
    assert_eq!(d.fake.calls.borrow()[0].program, theirs);
}

#[test]
fn the_python_a_windows_command_starts_is_the_last_that_is_named_in_it() {
    let named = |parts: &[&[u8]]| python_named_in(&parts.concat());
    let python = r"C:\Users\Ünï code\venv\Scripts\python.exe";
    let some = Some(python.to_owned());
    let bytes = python.as_bytes();
    // As pip's has it, before the script it starts, and as uv's has it, among its own data.
    assert_eq!(named(&[b"MZ\x90\0", b"#!", bytes, b"\r\nPK\x03\x04"]), some);
    assert_eq!(
        named(&[b"MZ\0uv.exe\0", bytes, b"\0\0\x2d\0\0\0UVUV"]),
        some
    );
    assert_eq!(named(&[b"MZ\0#!\"", bytes, b"\" -E\n"]), some);
    let older = br"D:\old\python.exe";
    assert_eq!(named(&[older, b"\0", bytes, b"\0a.exe b.EXE"]), some);
    let upper = br"d:\py\PYTHONW.EXE";
    assert_eq!(
        named(&[b"\0", upper, b"\0"]).as_deref(),
        Some(r"d:\py\PYTHONW.EXE")
    );
    for none in [
        b"MZ".as_slice(),
        b"",
        b".exe",
        b"python.exe",
        br"\python.exe",
        br"C:\tools\node.exe",
        b"C:\\\xff\\python.exe",
    ] {
        assert_eq!(named(&[none]), None, "{none:?}");
    }
}

#[test]
fn a_setting_for_uv_or_python_is_known_whatever_its_case_on_windows_alone() {
    for on in SYSTEMS {
        let d = with_uvx(Desk::on(on, &format!("switch-own-names-{on:?}")));
        let mut entry = d.theirs(serde_json::json!({}));
        entry["env"]["Uv_Cache_Dir"] = "/cache".into();
        entry["env"]["é"] = "x".into();
        d.settings("cursor", serde_json::json!({NAME: entry}));
        d.plan("cursor").unwrap();
        let given = var(&d.commands()[0], "Uv_Cache_Dir").is_some();
        assert_eq!(given, on == Platform::Windows, "{on:?}");
    }
}

#[cfg(unix)]
#[test]
fn a_command_that_leads_to_the_launcher_is_switched_as_the_version_the_launcher_starts() {
    for id in ALL {
        let d = desk(&format!("leads-{id}"));
        let link = d.link_to_launcher("bin");
        let mut entry = d.theirs(serde_json::json!({}));
        entry["command"] = "cpersona".into();
        entry["args"] = args_of_ours(id);
        d.settings(id, serde_json::json!({"memory": entry}));
        // Which `cpersona` the AI app finds depends on its own PATH.
        let row = d.row(id);
        assert!(row.app.other && !row.app.ours, "{id}: {row:?}");
        let before = d.now(id);
        let plan = d.plan(id).unwrap();
        assert_eq!((plan.starts, &*plan.from), (Start::Command, OURS), "{id}");
        assert!(d.commands().is_empty(), "{id}: nothing is asked");
        let row = d.agree(id, &plan).unwrap();
        assert!(row.app.ours && !row.app.other, "{id}: {row:?}");
        assert_eq!(d.servers(id)["memory"]["command"], d.launcher(), "{id}");
        assert_eq!(d.undo(id).unwrap().undo, None, "{id}");
        assert_eq!(d.now(id), before, "{id}");

        // One that names the link itself is CPersona+'s, and stays on no other install.
        let mut ours = d.theirs(serde_json::json!({}));
        ours["command"] = link.to_str().unwrap().into();
        ours["args"] = Json::Array(Vec::new());
        d.settings(beside(id), serde_json::json!({"memory": ours}));
        assert!(d.plan(id).unwrap().others.is_empty(), "{id}");
    }
}

#[test]
fn an_install_that_cannot_be_asked_is_not_switched() {
    let d = desk("not-asked");
    let own = d.program("bin/cpersona");
    let own = own.to_str().unwrap();
    let nowhere = d.root.join("gone/cpersona");
    for (command, args, script) in [
        // A script of the user's own, which can start with any program, and one that is
        // gone.
        (own, vec![], "#!/bin/sh\nexec something\n"),
        (own, vec![], "#!/usr/bin/env python3\n"),
        (own, vec![], "#!python3\n"),
        (own, vec![], ""),
        (nowhere.to_str().unwrap(), vec![], ""),
        // No way to ask it without the network, or in no known folder.
        ("pipx", vec!["run", "cpersona"], ""),
        ("uv", vec!["run", "cpersona"], ""),
        ("uv", vec!["run", "--directory", "relative", "cpersona"], ""),
        // Not where programs are.
        ("python3.99", vec!["-m", "cpersona"], ""),
        ("venv/bin/python", vec!["-m", "cpersona"], ""),
    ] {
        fs::write(own, script).unwrap();
        let mut entry = d.theirs(serde_json::json!({}));
        entry["command"] = command.into();
        entry["args"] = args.clone().into();
        d.settings("cursor", serde_json::json!({"memory": entry}));
        assert_eq!(d.row("cursor").switch_blocked, None, "{command} {args:?}");
        let before = d.now("cursor");
        assert_eq!(
            d.switch("cursor"),
            Err(Reason::Unversioned),
            "{command} {args:?}"
        );
        assert!(d.commands().is_empty(), "{command} {args:?} {script}");
        assert_eq!(d.now("cursor"), before);
    }
    // One that names its version is not asked.
    let mut entry = d.theirs(serde_json::json!({}));
    entry["command"] = "pipx".into();
    entry["args"] = vec!["run", "--spec", "cpersona==2.6.1", "cpersona"].into();
    d.settings("cursor", serde_json::json!({"memory": entry}));
    let plan = d.plan("cursor").unwrap();
    assert_eq!((plan.starts, plan.from.as_str()), (Start::Pipx, "2.6.1"));
}

#[test]
fn command_lines_that_say_more_than_to_start_cpersona_are_not_taken_over() {
    let d = desk("command-lines");
    let (checkout, another) = (&*whole("/src/cpersona"), &*whole("/src/other"));
    let server = &*whole("/src/cpersona/server.py");
    for (command, args) in [
        ("uvx", vec!["--env-file", ".env", "cpersona"]),
        ("uvx", vec!["--env-file=.env", "cpersona"]),
        ("uvx", vec!["--from", "cpersona", "another"]),
        ("uvx", vec!["--from", "wrapper", "wrapper", "cpersona"]),
        ("uvx", vec!["--unknown", "value", "cpersona"]),
        ("cpersona", vec!["service", "list"]),
        ("cpersona", vec!["stdio", "--more"]),
        ("uv", vec!["tool", "cpersona"]),
        // A folder that is not told, or is not changed to.
        ("uv", vec!["run", "server.py"]),
        (
            "uv",
            vec!["--directory", "src/cpersona", "run", "server.py"],
        ),
        ("uv", vec!["--project", checkout, "run", "server.py"]),
        ("uv", vec!["--directory", another, "run", "server.py"]),
        ("uv", vec!["--directory", checkout, "sync", "run"]),
        ("uv", vec!["run", "--env-file=.env", "cpersona"]),
        ("uv", vec!["run", "wrapper.py", "cpersona"]),
        ("uv", vec!["run", "python", "wrapper.py", "-m", "cpersona"]),
        ("python3", vec!["wrapper.py", "-m", "cpersona"]),
        ("python3", vec!["-m", "cpersona", "dashboard"]),
        ("python3", vec!["-c", "pass", "-m", "cpersona"]),
        ("python3", vec!["src/cpersona/server.py"]),
        ("python3", vec![server, "--more"]),
        ("pipx", vec!["cpersona"]),
        ("pipx", vec!["run", "cpersona", "tools"]),
    ] {
        let mut entry = d.theirs(serde_json::json!({}));
        entry["command"] = command.into();
        entry["args"] = args.clone().into();
        d.settings("cursor", serde_json::json!({NAME: entry}));
        let row = d.row("cursor");
        assert_eq!(
            row.switch_blocked,
            Some(Reason::NotTold),
            "{command} {args:?}"
        );
        stays(&d, "cursor", Reason::NotTold);
    }
}

#[test]
fn what_the_user_agreed_to_is_what_is_done() {
    for id in ALL {
        let d = desk(&format!("agreed-{id}"));
        d.written(id);
        let plan = d.plan(id).unwrap();
        // Since the plan was shown: another CPersona, and another store.
        *d.fake.their_version.borrow_mut() = "2.6.8".into();
        let before = d.now(id);
        assert_eq!(d.agree(id, &plan), Err(Reason::Changed), "{id}");
        *d.fake.their_version.borrow_mut() = "2.6.7".into();
        let moved = before.replace("memory.db", "moved.db");
        d.text(id, &moved);
        assert_eq!(d.agree(id, &plan), Err(Reason::Changed), "{id}");
        assert_eq!(d.now(id), moved, "{id}");
        // One more setting.
        let more = before.replace("HTTPS_PROXY", "ALL_PROXY");
        d.text(id, &more);
        assert_eq!(d.agree(id, &plan), Err(Reason::Changed), "{id}");
        // Someone else switched it, or took it out.
        d.text(id, &after(&d, id, &before));
        assert_eq!(d.agree(id, &plan), Err(Reason::Changed), "{id}");
        assert!(d.kept().is_empty(), "{id}");
        d.text(id, &before);
        assert!(d.agree(id, &plan).unwrap().app.ours, "{id}");
    }
}

#[test]
fn what_changes_while_the_install_is_asked_is_checked_again() {
    // The entry itself.
    let d = desk("while-asked-entry");
    d.settings(
        "cursor",
        serde_json::json!({NAME: d.theirs(serde_json::json!({}))}),
    );
    let theirs = serde_json::json!({NAME: d.theirs(serde_json::json!({"EMBEDDING_API_KEY": KEY}))});
    *d.fake.while_shell_starts.borrow_mut() = Some((d.file("cursor"), theirs));
    assert_eq!(d.plan("cursor"), Err(Reason::Changed));
    // Another client of its store.
    let d = desk("while-asked-other");
    d.settings(
        "cursor",
        serde_json::json!({NAME: d.theirs(serde_json::json!({}))}),
    );
    let theirs = serde_json::json!({NAME: d.theirs(serde_json::json!({"EMBEDDING_API_KEY": KEY}))});
    *d.fake.while_shell_starts.borrow_mut() = Some((d.file("codex"), theirs));
    assert_eq!(d.plan("cursor"), Err(Reason::StoreSettings));
}

#[test]
fn an_entry_that_changed_after_the_check_is_left() {
    for id in ALL {
        let d = desk(&format!("came-after-{id}"));
        let before = d.written(id);
        let all = apps(&d.places);
        let app = named(&all, id).unwrap();
        let own = app.own_entries().unwrap();
        let checked = own.iter().find(|e| e.name == "memory").unwrap();
        let now = before.replace("fixture-key-value", "another-key");
        d.text(id, &now);
        let start = || d.with(|c| c.start_ours(app, checked, Path::new(d.launcher())));
        assert_eq!(start(), Err(Reason::Changed), "{id}");
        assert_eq!(d.now(id), now, "{id}");
        d.text(id, "{");
        assert_eq!(start(), Err(Reason::Unreadable), "{id}");
        d.text(id, &before);
        assert_eq!(start(), Ok(()), "{id}");
    }
}

#[test]
fn a_switch_worked_only_when_the_settings_say_so() {
    for id in ALL {
        let d = desk(&format!("settled-{id}"));
        let before = d.written(id);
        let all = apps(&d.places);
        let own = named(&all, id).unwrap().own_entries().unwrap();
        let entry = own.iter().find(|e| e.name == "memory").unwrap();
        let ended = || {
            d.with(|c| c.starts_ours(id, entry.clone(), Path::new(d.launcher())))
                .map_err(|f| f.reason)
        };
        // Another program wrote the file as it was, after CPersona+ did.
        assert_eq!(ended(), Err(Reason::Failed), "{id}");
        let switched = after(&d, id, &before);
        // Or lost a setting, or an argument is left.
        d.text(id, &switched.replace("HTTPS_PROXY", "ALL_PROXY"));
        assert_eq!(ended(), Err(Reason::Failed), "{id}");
        let ours = args_of_ours(id).to_string();
        d.text(id, &switched.replace(&ours, r#"["cpersona"]"#));
        assert_eq!(ended(), Err(Reason::Failed), "{id}");
        d.text(id, &switched);
        assert!(ended().unwrap().app.ours, "{id}");
    }
}

#[test]
fn a_plan_names_the_apps_that_stay_on_another_install() {
    for id in ALL {
        let d = desk(&format!("others-{id}"));
        let entry = |args: &str, store: &str| {
            let mut entry = uvx(serde_json::json!({DB_PATH: store}));
            entry["args"] = vec![args].into();
            entry
        };
        let mine = entry("cpersona", &d.store);
        d.settings(id, serde_json::json!({"memory": mine}));
        let others = || d.plan(id).unwrap().others;
        assert!(
            others().is_empty(),
            "{id}: the entry itself is none of them"
        );

        let other = beside(id);
        let theirs = |entry: Json| d.settings(other, serde_json::json!({"memory": entry}));
        theirs(entry("cpersona==2.6.9", &d.store));
        assert_eq!(others(), [other], "{id}");
        // One such entry more in the app's own settings, which is another entry still.
        d.settings(id, serde_json::json!({"notes": mine}));
        let mut both = [id, other];
        both.sort_by_key(|id| ALL.iter().position(|a| a == id));
        assert_eq!(others(), both, "{id}");
        with_servers(&d.file(id), |all| _ = all.remove("notes"));

        // It goes on starting nothing, or CPersona+'s, or opens another store.
        let mut off = entry("cpersona", &d.store);
        off["enabled"] = false.into();
        for entry in [off, d.ours(), entry("cpersona", &whole("/another.db"))] {
            theirs(entry.clone());
            assert!(others().is_empty(), "{id}: {entry}");
        }

        // The user agreed to what was shown: one that came since is shown first.
        let plan = d.plan(id).unwrap();
        theirs(entry("cpersona", &d.store));
        assert_eq!(d.agree(id, &plan), Err(Reason::Changed), "{id}");
        assert!(d.switch(id).unwrap().app.ours, "{id}");
        assert_eq!(d.servers(other)["memory"], entry("cpersona", &d.store));

        // One came beside the one it names, and then in its place. Once that one is
        // switched too and no other is there, the user agreed to more than what is left.
        let d = desk(&format!("fewer-others-{id}"));
        let mine = entry("cpersona", &d.store);
        for app in [id, other] {
            d.settings(app, serde_json::json!({"memory": mine}));
        }
        let plan = d.plan(id).unwrap();
        assert_eq!(plan.others, [other], "{id}");
        let third = if id == "agy" { "cursor" } else { "agy" };
        d.settings(third, serde_json::json!({"memory": mine}));
        assert_eq!(d.agree(id, &plan), Err(Reason::Changed), "{id}");
        d.switch(other).unwrap();
        assert_eq!(d.agree(id, &plan), Err(Reason::Changed), "{id}");
        fs::remove_file(d.file(third)).unwrap();
        assert!(d.agree(id, &plan).unwrap().app.ours, "{id}");
    }
}

#[test]
fn without_a_copy_nothing_is_switched() {
    for id in ALL {
        let d = desk(&format!("no-copy-{id}"));
        let before = d.written(id);
        d.write("copies", "a file where the folder should be");
        assert_eq!(d.switch(id), Err(Reason::NoCopy), "{id}");
        assert_eq!(d.now(id), before, "{id}");
    }
}

#[test]
fn of_several_entries_the_first_that_can_be_is_switched() {
    for id in ALL {
        let d = desk(&format!("several-{id}"));
        let url = serde_json::json!({"url": "https://memory.example/mcp"});
        let entry = d.theirs(serde_json::json!({}));
        d.settings(
            id,
            serde_json::json!({NAME: url, "memory": entry, "other": entry}),
        );
        assert_eq!(d.plan(id).unwrap().entry, "memory", "{id}");
        let row = d.switch(id).unwrap();
        assert!(row.app.ours && row.app.other, "{id}");
        assert_eq!(d.servers(id)[NAME], url, "{id}");
        assert_eq!(d.servers(id)["other"], entry, "{id}");
        // The other one is offered beside CPersona+'s, which stays connected.
        assert_eq!((row.blocked, row.switch_blocked), (None, None), "{id}");
        let one = d.now(id);
        assert_eq!(d.plan(id).unwrap().entry, "other", "{id}");
        let row = d.switch(id).unwrap();
        assert_eq!(row.undo, Some(Undo::Ready), "{id}");
        assert_eq!(d.servers(id)["other"]["command"], d.launcher(), "{id}");
        // What is left is a server's, and the row says so.
        assert!(row.app.ours && row.app.other, "{id}");
        assert_eq!(row.switch_blocked, Some(Reason::Remote), "{id}");
        assert_eq!(d.plan(id), Err(Reason::Remote), "{id}");
        // The switches are undone from the last to the first.
        let row = d.undo(id).unwrap();
        assert_eq!(d.now(id), one, "{id}");
        assert_eq!(
            (row.switch_blocked, row.undo),
            (None, Some(Undo::Ready)),
            "{id}"
        );
        let row = d.undo(id).unwrap();
        assert_eq!(d.servers(id)["memory"], entry, "{id}");
        assert!(!row.app.ours, "{id}");
        assert_eq!(row.undo, None, "{id}");
        // None can be: the first says why.
        let d = desk(&format!("several-none-{id}"));
        d.settings(
            id,
            serde_json::json!({NAME: url, "memory": uvx(serde_json::json!({}))}),
        );
        stays(&d, id, Reason::Remote);
    }
}

#[test]
fn the_last_switch_is_undone_first_wherever_its_entry_is() {
    for id in ALL {
        let d = desk(&format!("undo-order-{id}"));
        let elsewhere = uvx(serde_json::json!({DB_PATH: whole("/another.db")}));
        let first = d.theirs(serde_json::json!({}));
        d.settings(id, serde_json::json!({"a": first, "b": elsewhere}));
        let before = d.now(id);
        // Another client keeps the first entry from a switch, for now.
        let other = beside(id);
        let keyed = d.theirs(serde_json::json!({"EMBEDDING_API_KEY": KEY}));
        d.settings(other, serde_json::json!({"memory": keyed}));
        assert_eq!(d.plan(id).unwrap().entry, "b", "{id}");
        d.switch(id).unwrap();
        let one = d.now(id);
        fs::remove_file(d.file(other)).unwrap();
        assert_eq!(d.plan(id).unwrap().entry, "a", "{id}");
        assert_eq!(d.switch(id).unwrap().undo, Some(Undo::Ready), "{id}");

        assert_eq!(d.undo(id).unwrap().undo, Some(Undo::Ready), "{id}");
        assert_eq!(d.now(id), one, "{id}");
        assert_eq!(d.undo(id).unwrap().undo, None, "{id}");
        assert_eq!(d.now(id), before, "{id}");
    }
}

#[test]
fn every_way_toml_and_json_spell_an_entry_is_switched_in_place() {
    let d = desk("spellings");
    let s = Json::from(d.store.as_str()).to_string();
    // `COMMAND` and `ARGS` stand for the texts that change.
    let toml = [
        "[mcp_servers.memory]\ncommand = COMMAND\nenv = { CPERSONA_DB_PATH = {s} }\nargs = ARGS # why\n",
        "mcp_servers = { memory = { args = ARGS, command = COMMAND, env = { CPERSONA_DB_PATH = {s} } } }\n",
        "mcp_servers.memory.command = COMMAND\nmcp_servers.memory.args = ARGS\nmcp_servers.memory.env.CPERSONA_DB_PATH = {s}\n",
        "[mcp_servers.\"memory\"]\r\ncommand = COMMAND\r\nargs = ARGS\r\n[mcp_servers.\"memory\".env]\r\nCPERSONA_DB_PATH = {s}\r\n",
        "[mcp_servers]\n[mcp_servers.\"\u{e9}\"]\ncommand = \"x\"\n[mcp_servers.memory]\ncommand = COMMAND\nargs = ARGS\nenv.CPERSONA_DB_PATH = {s}",
    ];
    let json = [
        r#"{"mcpServers":{"memory":{"command":COMMAND,"args":ARGS,"env":{"CPERSONA_DB_PATH":{s}}}}}"#,
        r#"{"é": 1, "mcpServers" : { "mem\u006fry" : { "args":ARGS , "env":{"CPERSONA_DB_PATH":{s}},"command" :COMMAND } } }"#,
        // Of a name given twice, readers take the last.
        r#"{"mcpServers":{"memory":{"command":"no"}},"mcpServers":{"memory":{"command":"no"},"memory":{"command":"no","command":COMMAND,"args":["no"],"args":ARGS,"env":{"CPERSONA_DB_PATH":{s}}}}}"#,
    ];
    let forms = toml
        .map(|t| ("codex", t))
        .into_iter()
        .chain(json.map(|j| ("cursor", j)))
        .chain(json.map(|j| ("desktop", j)));
    for (id, form) in forms {
        for (command, args) in [
            (r#""uvx""#, r#"["cpersona"]"#),
            (
                r#""uvx""#,
                "[\n  \"--python\", \"3.12\",\n  \"cpersona\"\n]",
            ),
        ] {
            let form = form.replace("{s}", &s);
            let text =
                |command: &str, args: &str| form.replace("COMMAND", command).replace("ARGS", args);
            d.text(id, &text(command, args));
            let row = d.switch(id);
            assert!(row.as_ref().is_ok_and(|r| r.app.ours), "{row:?} {form}");
            let wanted = text(&launcher_in(&d, id), &args_of_ours(id).to_string());
            assert_eq!(d.now(id), wanted, "{form}");
        }
    }
    // An entry that gives no arguments is given some only where the app needs them.
    let json = r#"{"mcpServers":{"memory":{"command":COMMAND,"env":{"CPERSONA_DB_PATH":{s}}}}}"#;
    for (id, form, given) in [
        (
            "codex",
            "[mcp_servers.memory]\ncommand = COMMAND\nenv = { CPERSONA_DB_PATH = {s} }\n",
            "",
        ),
        ("desktop", json, ""),
        ("cursor", json, r#", "args": ["stdio"]"#),
    ] {
        let command = d.program("bin/cpersona");
        fs::write(
            command,
            script(&whole(r"\v\python.exe").replace('\\', SLASH)),
        )
        .unwrap();
        let form = form.replace("{s}", &s);
        let before = form.replace("COMMAND", r#""cpersona""#);
        d.text(id, &before);
        assert!(d.switch(id).unwrap().app.ours, "{form}");
        let ours = launcher_in(&d, id) + given;
        assert_eq!(d.now(id), form.replace("COMMAND", &ours));
        assert!(d.undo(id).is_ok(), "{form}");
        assert_eq!(d.now(id), before);
        // The next app opens the same store.
        fs::remove_file(d.file(id)).unwrap();
    }
}

#[test]
fn a_plan_names_the_settings_and_holds_no_value() {
    for id in ALL {
        let d = desk(&format!("no-value-{id}"));
        d.written(id);
        let plan = d.plan(id).unwrap();
        let said = serde_json::to_value(&plan).unwrap();
        let row = serde_json::to_string(&d.agree(id, &plan).unwrap()).unwrap();
        for text in [said.to_string(), row.clone(), format!("{plan:?}")] {
            assert!(
                !text.contains("fixture-") && !text.contains("6e1"),
                "{text}"
            );
        }
        assert!(!row.contains("memory"), "{row}");
        assert!(row.contains(r#""undo":"ready""#), "{row}");
        assert_eq!(said["starts"], "uvx");
        // As the screen sends it back.
        assert_eq!(serde_json::from_value::<Plan>(said).unwrap(), plan);
    }
    let words = [
        (Reason::Remote, "remote"),
        (Reason::NotTold, "not_told"),
        (Reason::Newer, "newer"),
        (Reason::Unversioned, "unversioned"),
        (Reason::FolderOnly, "folder_only"),
        (Reason::TurnedOff, "turned_off"),
    ];
    for (reason, word) in words {
        assert_eq!(serde_json::to_value(reason).unwrap(), word);
    }
}

/// The question put to a real Python, where there is one.
#[test]
fn a_python_says_the_version_of_its_cpersona_or_of_the_checkouts() {
    let mut d = desk("real-python");
    // Python does not start on Windows without what the system gives every program.
    d.env = std::env::vars_os().collect();
    let path = std::env::var_os("PATH").unwrap_or_default();
    let name = if cfg!(windows) { "python" } else { "python3" };
    let dirs = std::env::split_paths(&path);
    // Windows has a program of that name there that only opens its store.
    let mut dirs = dirs.filter(|dir| !d.places.passes_over(dir));
    let Some(python) = dirs.find_map(|dir| program_in(Platform::HERE, &dir, name)) else {
        return;
    };
    d.write("lib/cpersona/__init__.py", "__version__ = \"2.6.4\"\n");
    d.write("old/cpersona/__init__.py", "");
    d.write(
        "old/cpersona-2.4.1.dist-info/METADATA",
        "Name: cpersona\nVersion: 2.4.1\n",
    );
    d.write(
        "new/cpersona/cpersona/__init__.py",
        "__version__ = \"2.8.0\"\n",
    );
    d.write("bare/cpersona/server.py", "");
    let asked = |lib: &str, args: &[&str]| {
        let entry = serde_json::json!({"command": python, "args": args, "env": {
            DB_PATH: d.store, "PYTHONPATH": d.root.join(lib), "PATH": "/usr/bin:/bin",
        }});
        d.settings("cursor", serde_json::json!({NAME: entry}));
        d.with(|c| {
            Connector {
                sys: &Host,
                version: "9",
                ..*c
            }
            .plan("cursor")
        })
        .map(|plan| plan.from)
        .map_err(|f| f.reason)
    };
    let module = ["-m", "cpersona"];
    assert_eq!(asked("lib", &module), Ok("2.6.4".into()));
    assert_eq!(asked("old", &module), Ok("2.4.1".into()));
    assert_eq!(asked("none", &module), Err(Reason::Unversioned));
    // A checkout's own version, though that Python has another one installed, and none
    // when the checkout does not tell it.
    let server = |checkout: &str| d.root.join(checkout).join("server.py");
    let new = server("new/cpersona");
    assert_eq!(asked("lib", &[new.to_str().unwrap()]), Ok("2.8.0".into()));
    let bare = server("bare/cpersona");
    let told = asked("lib", &[bare.to_str().unwrap()]);
    assert_eq!(told, Err(Reason::Unversioned));
}
