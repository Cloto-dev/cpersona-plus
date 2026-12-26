//! Connecting an AI app to a registered server, and back to this computer.

use super::*;

pub(super) const HOME: &str = "r_7f3a9c2e";
pub(super) const WORK: &str = "r_00000001";
/// The first version that has the relay.
const RELAYS: &str = "2.7.0b3";

pub(super) fn to(id: &str) -> Target {
    Target::Remote { id: id.to_owned() }
}

pub(super) fn uses(id: &str) -> Option<Uses> {
    Some(Uses::Remote { id: id.to_owned() })
}

impl Desk {
    /// As [`Desk::on`], with a CPersona that relays and two registered servers.
    pub(super) fn with_remotes(on: Platform, name: &str) -> Desk {
        let mut d = Desk::on(on, name);
        d.version = RELAYS;
        d.remotes = vec![HOME.into(), WORK.into()];
        d
    }

    pub(super) fn connect_to(&self, id: &str, to: &Target) -> Result<Row, Reason> {
        let entry = |c: &Connector| c.connect_entry_to(id, &c.command(id), to);
        self.with(entry).map_err(|f| f.reason)
    }
}

#[test]
fn an_app_is_connected_to_a_server_by_its_id_alone_and_back() {
    let each = |on| ALL.map(|id| (on, id));
    for (on, id) in SYSTEMS.into_iter().flat_map(each) {
        let d = Desk::with_remotes(on, &format!("to-{on:?}-{id}"));
        d.settings(id, serde_json::json!({}));
        let relay = |server: &str| serde_json::json!(["proxy", "--remote", server]);

        // From none, to one server and to another.
        for server in [HOME, WORK] {
            let before = d.now(id);
            let row = d.connect_to(id, &to(server)).unwrap();
            assert_eq!(row.uses, uses(server), "{on:?} {id}");
            assert_eq!(row, d.row(id));
            assert!(row.app.ours && !row.app.other && row.remote.is_none());
            let servers = d.servers(id);
            let names: Vec<_> = servers.keys().map(String::as_str).collect();
            assert_eq!(names, ["cpersona", "files"], "{on:?} {id}");
            assert_eq!(servers["files"], serde_json::json!({"command": "npx"}));
            let entry = &servers["cpersona"];
            assert_eq!(entry["command"], d.launcher(), "{on:?} {id}");
            assert_eq!(entry["args"], relay(server), "{on:?} {id}");
            let env = entry.get("env").and_then(Json::as_object);
            assert!(env.is_none_or(|env| env.is_empty()), "{entry}");
            // The first copy is of the file as the user had it.
            assert_eq!(d.kept()[0].1, before.as_bytes(), "{on:?} {id}");
            fs::remove_dir_all(d.copies()).unwrap();

            // Again changes nothing.
            let there = d.now(id);
            assert_eq!(d.connect_to(id, &to(server)), Ok(row), "{on:?} {id}");
            assert_eq!(d.now(id), there);
            assert_eq!(d.kept(), []);
        }

        // Back: the same entry as if the app had never been elsewhere.
        let row = d.connect_to(id, &Target::Local).unwrap();
        assert_eq!(row.uses, Some(Uses::Local), "{on:?} {id}");
        let back = d.servers(id);
        d.disconnect(id).unwrap();
        d.connect(id).unwrap();
        assert_eq!(back, d.servers(id), "{on:?} {id}");
        assert_eq!(
            back["cpersona"]["env"],
            serde_json::json!({DB_PATH: d.store})
        );

        // An entry for a server is removed as any other of ours.
        d.connect_to(id, &to(HOME)).unwrap();
        let row = d.disconnect(id).unwrap();
        assert_eq!((row.app.ours, row.uses), (false, None), "{on:?} {id}");
        assert_eq!(d.servers(id).len(), 1);
    }
}

#[test]
fn only_the_entry_is_replaced_in_a_file_the_app_edits_itself() {
    let mut d = Desk::with_remotes(Platform::HERE, "in-place");
    d.remotes = vec![HOME.into()];
    let launcher = Json::from(d.launcher()).to_string();
    let store = Json::from(d.store.as_str()).to_string();
    let before = format!(
        r#"{{
    "theme":   "dark",
    "mcpServers": {{
        "files": {{ "command": "npx", "env": {{ "TOKEN": "x" }} }},
        "memory": {{ "command": {launcher}, "args": ["stdio"], "env": {{ "{DB_PATH}": {store} }} }},
        "later": {{ "command":"y" }}
    }},
    "last": [1,  2]
}}
"#
    );
    fs::create_dir_all(d.file("cursor").parent().unwrap()).unwrap();
    fs::write(d.file("cursor"), &before).unwrap();
    d.connect_to("cursor", &to(HOME)).unwrap();
    let text = d.now("cursor");
    for kept in [
        r#""theme": "dark""#,
        r#""files": { "command": "npx", "env": { "TOKEN": "x" } }"#,
        r#""later": { "command":"y" }"#,
        r#""last": [1,  2]"#,
    ] {
        assert!(text.contains(kept), "{kept} is not in {text}");
    }
    // Under the name the user knows it by, and in its place.
    let names = ["\"files\"", "\"memory\"", "\"later\""].map(|name| text.find(name));
    assert!(names.is_sorted() && names[0].is_some(), "{text}");
    assert!(!text.contains(DB_PATH) && !text.contains("\"cpersona\""));
    assert_eq!(d.row("cursor").uses, uses(HOME));
}

#[test]
fn an_entry_keeps_its_name_where_the_apps_own_command_writes_it() {
    for id in WITH_COMMAND {
        let d = Desk::with_remotes(Platform::HERE, &format!("name-{id}"));
        d.settings(
            id,
            serde_json::json!({"memory": d.ours(), "more": d.ours()}),
        );
        d.connect_to(id, &to(HOME)).unwrap();
        let servers = d.servers(id);
        let names: Vec<_> = servers.keys().map(String::as_str).collect();
        assert_eq!(names, ["files", "memory"], "{id}: one entry is left");
        // The command could not remove one of this name, and there would be two.
        let d = Desk::with_remotes(Platform::HERE, &format!("flag-{id}"));
        d.settings(id, serde_json::json!({"-x": d.ours()}));
        let before = d.now(id);
        assert_eq!(d.connect_to(id, &to(HOME)), Err(Reason::Failed), "{id}");
        assert_eq!(d.now(id), before, "{id}");
    }
}

#[test]
fn what_is_in_the_way_of_a_store_is_not_in_the_way_of_a_server() {
    let mut d = Desk::with_remotes(Platform::HERE, "store-in-the-way");
    d.settings("cursor", serde_json::json!({}));
    d.connect_to("cursor", &to(HOME)).unwrap();
    // Another AI app opens the store with a setting of its own.
    let other = uvx(serde_json::json!({DB_PATH: d.store, "EMBEDDING_MODE": "none"}));
    d.settings("agy", serde_json::json!({"cpersona": other}));
    let row = d.row("cursor");
    assert_eq!(row.blocked, None, "the entry is there");
    assert_eq!(row.local_blocked, Some(Reason::StoreSettings));
    assert_eq!(row.remote_blocked, None);
    let there = d.now("cursor");
    let back = d.connect_to("cursor", &Target::Local);
    assert_eq!(back, Err(Reason::StoreSettings));
    assert_eq!(d.now("cursor"), there);
    assert!(d.connect_to("cursor", &to(WORK)).is_ok());
    // Of an app that is not connected the two are told in the same way.
    let desktop = d.row("desktop");
    assert_eq!(desktop.blocked, Some(Reason::StoreSettings));
    assert_eq!(desktop.local_blocked, desktop.blocked);
    assert_eq!(desktop.remote_blocked, None);
    // It is not in the way of an entry that is there already.
    d.running.clear();
    fs::remove_file(d.file("agy")).unwrap();
    d.connect_to("cursor", &Target::Local).unwrap();
    d.settings(
        "agy",
        serde_json::json!({"cpersona": uvx(serde_json::json!({DB_PATH: d.store, "EMBEDDING_MODE": "none"}))}),
    );
    assert_eq!(d.row("cursor").local_blocked, None);
}

#[test]
fn an_app_is_not_connected_to_a_server_the_relay_cannot_reach() {
    let mut d = Desk::with_remotes(Platform::HERE, "no-relay");
    d.settings("cursor", serde_json::json!({}));
    let before = d.now("cursor");
    let gone = to("r_deadbeef");
    assert_eq!(d.connect_to("cursor", &gone), Err(Reason::UnknownRemote));
    for (version, blocked) in [
        ("2.6.19", Some(Reason::NoRelay)),
        ("2.7.0b1", Some(Reason::NoRelay)),
        ("2.7.0b2", Some(Reason::NoRelay)),
        ("2.7.0b3", None),
        ("2.7.0", None),
        ("2.8.1", None),
    ] {
        d.version = version;
        assert_eq!(d.row("cursor").remote_blocked, blocked, "{version}");
        if let Some(reason) = blocked {
            assert_eq!(d.connect_to("cursor", &to(HOME)), Err(reason));
        }
    }
    d.set_up = false;
    assert_eq!(d.connect_to("cursor", &to(HOME)), Err(Reason::NotSetUp));
    d.set_up = true;
    fs::write(d.file("cursor"), "{").unwrap();
    assert_eq!(d.connect_to("cursor", &to(HOME)), Err(Reason::Unreadable));
    assert_eq!(d.now("cursor"), "{");
    fs::write(d.file("cursor"), &before).unwrap();
    d.settings(
        "cursor",
        serde_json::json!({"cpersona": uvx(serde_json::json!({}))}),
    );
    assert_eq!(d.connect_to("cursor", &to(HOME)), Err(Reason::OtherInstall));
    assert_eq!(d.row("cursor").uses, Some(Uses::OtherLocal));
}

#[test]
fn a_change_that_did_not_come_about_is_told() {
    for behaves in [Behaves::Fails, Behaves::Lies] {
        for id in WITH_COMMAND {
            let d = Desk::with_remotes(Platform::HERE, &format!("untold-{id}"));
            d.settings(id, serde_json::json!({"cpersona": d.ours()}));
            d.fake.behaves.set(behaves);
            assert_eq!(d.connect_to(id, &to(HOME)), Err(Reason::Failed), "{id}");
            assert_eq!(d.row(id).uses, Some(Uses::Local), "{id}");
        }
    }
}

#[test]
fn connecting_without_a_place_leaves_the_place_as_it_is() {
    for id in ALL {
        let d = Desk::with_remotes(Platform::HERE, &format!("as-it-is-{id}"));
        d.settings(id, serde_json::json!({}));
        d.connect_to(id, &to(HOME)).unwrap();
        let there = d.now(id);
        assert_eq!(d.connect(id).unwrap().uses, uses(HOME), "{id}");
        assert_eq!(d.now(id), there, "{id}");
        // An entry for this computer stays so too.
        d.disconnect(id).unwrap();
        d.connect(id).unwrap();
        assert_eq!(d.connect(id).unwrap().uses, Some(Uses::Local), "{id}");
    }
}

/// One in a folder's settings holds there alone, so the user's own get one of their own.
#[test]
fn an_entry_a_folder_has_does_not_stand_for_the_users_own() {
    let d = Desk::with_remotes(Platform::HERE, "folder");
    let projects = serde_json::json!({"mcpServers": {}, "projects": {
        "/work": {"mcpServers": {"cpersona": d.ours()}},
    }});
    d.write("home/.claude.json", &projects.to_string());
    assert_eq!(d.row("code").uses, Some(Uses::Local));
    // Nothing to do, as for connecting without a place.
    d.connect_to("code", &Target::Local).unwrap();
    assert_eq!(d.servers("code").len(), 0);
    let row = d.connect_to("code", &to(HOME)).unwrap();
    assert_eq!(row.uses, uses(HOME));
    assert_eq!(d.servers("code").len(), 1);
    let (all, _) = settings_in(&d.file("code"));
    assert_eq!(all["projects"], projects["projects"]);
}

#[test]
fn a_server_an_app_was_given_by_hand_is_told_by_its_origin_alone() {
    let relay = |env: Json| {
        serde_json::json!({
            "command": "python3", "args": ["-m", "cpersona.proxy_stdio"], "env": env,
        })
    };
    let at = |url: &str| serde_json::json!({"url": url});
    let d = Desk::new("by-hand");
    for (entry, origin) in [
        (
            at("https://memory.example/mcp"),
            Some("https://memory.example"),
        ),
        (
            at("https://user:pass@memory.example:8443/a/mcp?key=k#f"),
            Some("https://memory.example:8443"),
        ),
        (
            at("http://192.0.2.5:8402/mcp"),
            Some("http://192.0.2.5:8402"),
        ),
        (at("${MEMORY_URL}"), None),
        (at("file:///secret"), None),
        (
            relay(serde_json::json!({
                "CPERSONA_REMOTE_URL": "https://memory.example/mcp",
                "CPERSONA_AUTH_TOKEN": "token",
            })),
            Some("https://memory.example"),
        ),
        (relay(serde_json::json!({})), None),
        // Another install's relay to a server that is registered here.
        (
            serde_json::json!({"command": "uvx", "args": ["cpersona", "proxy", "--remote", HOME]}),
            None,
        ),
    ] {
        d.settings("cursor", serde_json::json!({"cpersona": entry}));
        let row = d.row("cursor");
        let origin = origin.map(str::to_owned);
        assert_eq!(row.uses, Some(Uses::OtherRemote { origin }), "{entry}");
        assert_eq!(row.switch_blocked, Some(Reason::Remote), "{entry}");
        assert_eq!(row.local, None, "{entry}");
    }
}

#[test]
fn an_entry_for_a_server_opens_no_store_here() {
    let d = Desk::with_remotes(Platform::HERE, "no-store");
    d.settings("cursor", serde_json::json!({}));
    d.connect_to("cursor", &to(HOME)).unwrap();
    // One written by hand can name a store too, which the relay does not open.
    let mut entry = d.ours();
    entry["args"] = serde_json::json!(["proxy", "--remote", HOME]);
    entry["env"]["EMBEDDING_MODE"] = "none".into();
    d.settings("agy", serde_json::json!({"cpersona": entry}));
    assert!(stores_in_use(&d.places).is_empty());
    assert_eq!(d.row("desktop").blocked, None, "it is not compared either");
}

#[test]
fn a_change_that_leaves_settings_out_is_told_before_it_is_made() {
    let d = Desk::with_remotes(Platform::HERE, "drops");
    let mut entry = d.ours();
    d.settings("cursor", serde_json::json!({"cpersona": entry}));
    assert!(!d.row("cursor").drops_settings);
    entry["env"]["EMBEDDING_API_KEY"] = "k".into();
    d.settings("cursor", serde_json::json!({"cpersona": entry}));
    assert!(d.row("cursor").drops_settings);
    d.connect_to("cursor", &to(HOME)).unwrap();
    assert!(!d.now("cursor").contains("EMBEDDING_API_KEY"));
    let kept = d.kept();
    let copy = String::from_utf8(kept.last().unwrap().1.clone()).unwrap();
    assert!(copy.contains("EMBEDDING_API_KEY"));
}

#[test]
fn the_apps_that_use_a_server_are_found_in_every_place_they_are_set() {
    let d = Desk::with_remotes(Platform::HERE, "who-uses");
    let on = |server: &str| -> Vec<_> {
        let all = apps_on_servers(&d.places).into_iter();
        all.filter(|(_, on)| on.iter().any(|on| on == server))
            .map(|(app, _)| app)
            .collect()
    };
    assert_eq!(on(HOME), [""; 0]);
    for id in ["cursor", "codex"] {
        d.settings(id, serde_json::json!({}));
        d.connect_to(id, &to(HOME)).unwrap();
    }
    d.settings("agy", serde_json::json!({}));
    d.connect_to("agy", &to(WORK)).unwrap();
    // In one folder only, and by another install.
    let relay =
        serde_json::json!({"command": "uvx", "args": ["cpersona", "proxy", "--remote", HOME]});
    let projects = serde_json::json!({"projects": {"/work": {"mcpServers": {"m": relay}}}});
    d.write("home/.claude.json", &projects.to_string());
    assert_eq!(on(HOME), ["code", "codex", "cursor"]);
    assert_eq!(on(WORK), ["agy"]);
}

/// With the plugin, for an app that takes one: its hooks speak of the tools the agent has,
/// wherever those keep their memories.
#[test]
fn the_plugin_comes_with_an_entry_for_a_server_too() {
    let mut d = Desk::with_remotes(Platform::HERE, "plugin").packaged();
    d.version = RELAYS;
    d.settings("code", serde_json::json!({}));
    let connect = |to: &Target| {
        let connect = |c: &Connector| c.connect("code", Some(plugin::Plugin::Absent), Some(to));
        d.with(connect).unwrap()
    };
    let row = connect(&to(HOME));
    assert_eq!(row.uses, uses(HOME));
    assert_eq!(row.plugin, Some(plugin::Plugin::Installed));
    let row = connect(&Target::Local);
    assert_eq!(row.uses, Some(Uses::Local));
    assert_eq!(row.plugin, Some(plugin::Plugin::Installed));
}
