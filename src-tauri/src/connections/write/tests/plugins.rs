//! CPersona's plugin in Claude Code and Codex, with stand-ins that do to the settings what
//! the real commands (Claude Code 2.1.355, Codex 0.177.3) were seen to do.

use std::collections::BTreeMap;

use super::super::plugin::{Plugin, marketplace_turn};
use super::*;

const WITH_PLUGIN: [&str; 2] = ["code", "codex"];
pub const OURS: &str = "cpersona@cpersona-plus";
const PUBLIC: &str = "cpersona@cpersona";

fn read(file: &Path) -> Json {
    let text = fs::read_to_string(file).unwrap_or_default();
    match file.extension().is_some_and(|x| x == "toml") {
        true => toml::from_str(&text).unwrap(),
        false if text.is_empty() => serde_json::json!({}),
        false => serde_json::from_str(&text).unwrap(),
    }
}

fn write(file: &Path, all: &Json) {
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    let text = match file.extension().is_some_and(|x| x == "toml") {
        true => toml::to_string(all).unwrap(),
        false => serde_json::to_string_pretty(all).unwrap(),
    };
    fs::write(file, text).unwrap();
}

/// `at[name]`, an object, made when it is not there.
fn table<'j>(at: &'j mut Json, name: &str) -> &'j mut serde_json::Map<String, Json> {
    let at = &mut at[name];
    if at.is_null() {
        *at = serde_json::json!({});
    }
    at.as_object_mut().unwrap()
}

fn copy(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap();
    for entry in fs::read_dir(from).unwrap().flatten() {
        match entry.path().is_dir() {
            true => copy(&entry.path(), &to.join(entry.file_name())),
            false => drop(fs::copy(entry.path(), to.join(entry.file_name())).unwrap()),
        }
    }
}

/// The folder of a plugin in a marketplace's folder, as its marketplace.json says.
fn plugin_in(folder: &Path, name: &str) -> Option<PathBuf> {
    let listed: Json =
        serde_json::from_slice(&fs::read(folder.join(".claude-plugin/marketplace.json")).ok()?)
            .ok()?;
    let mut plugins = listed["plugins"].as_array()?.iter();
    let plugin = plugins.find(|p| p["name"] == name)?;
    Some(folder.join(plugin["source"].as_str()?.strip_prefix("./")?))
}

/// What the real command does; None when it fails, and for a form it does not take.
pub fn obey(call: &Call, tool: &str, said: &[&str]) -> Option<()> {
    let home = PathBuf::from(var(call, "HOME")?);
    match tool {
        "claude" => claude(&home.join(".claude/settings.json"), said),
        "codex" => codex(settings_file(call, tool).parent()?, said),
        _ => None,
    }
}

fn claude(file: &Path, said: &[&str]) -> Option<()> {
    let mut all = read(file);
    match said {
        ["plugin", "marketplace", "add", folder] => {
            let listed = Path::new(folder).join(".claude-plugin/marketplace.json");
            let listed: Json = serde_json::from_slice(&fs::read(listed).ok()?).ok()?;
            let source = serde_json::json!({"source": {"source": "directory", "path": folder}});
            table(&mut all, "extraKnownMarketplaces")
                .insert(listed["name"].as_str()?.to_owned(), source);
        }
        ["plugin", "marketplace", "remove", name] => {
            table(&mut all, "extraKnownMarketplaces").remove(*name)?;
            let theirs = format!("@{name}");
            for of_plugins in ["enabledPlugins", "pluginConfigs"] {
                table(&mut all, of_plugins).retain(|id, _| !id.ends_with(&theirs));
            }
        }
        ["plugin", "install", id, "--scope", "user", config @ ..] => {
            let (name, from) = id.split_once('@')?;
            let folder = all["extraKnownMarketplaces"][from]["source"]["path"].as_str()?;
            let plugin = plugin_in(Path::new(folder), name)?;
            fs::metadata(plugin.join(".claude-plugin/plugin.json")).ok()?;
            match config {
                [] => {}
                ["--config", set] => {
                    let (key, value) = set.split_once('=')?;
                    let options = serde_json::json!({"options": {key: value}});
                    table(&mut all, "pluginConfigs").insert((*id).to_owned(), options);
                }
                _ => return None,
            }
            table(&mut all, "enabledPlugins").insert((*id).to_owned(), true.into());
        }
        ["plugin", "uninstall", id, "--scope", "user"] => {
            table(&mut all, "enabledPlugins").remove(*id)?;
            table(&mut all, "pluginConfigs").remove(*id);
        }
        _ => return None,
    }
    write(file, &all);
    Some(())
}

fn codex(dir: &Path, said: &[&str]) -> Option<()> {
    let file = dir.join("config.toml");
    let copies = |id: &str| {
        let (name, from) = id.split_once('@').unwrap();
        dir.join("plugins/cache").join(from).join(name)
    };
    let mut all = read(&file);
    match said {
        ["plugin", "marketplace", "add", folder] => {
            let listed = Path::new(folder).join(".claude-plugin/marketplace.json");
            let listed: Json = serde_json::from_slice(&fs::read(listed).ok()?).ok()?;
            // It writes the folder with the links on the way to it followed.
            let folder = fs::canonicalize(folder).ok()?;
            let source = serde_json::json!({"source_type": "local", "source": folder});
            let there = table(&mut all, "marketplaces");
            let name = listed["name"].as_str()?;
            if there
                .get(name)
                .is_some_and(|t| t["source"] != source["source"])
            {
                return None;
            }
            there.insert(name.to_owned(), source);
        }
        // It leaves the plugin.
        ["plugin", "marketplace", "remove", name] => {
            table(&mut all, "marketplaces").remove(*name)?;
        }
        ["plugin", "add", id] => {
            let (name, from) = id.split_once('@')?;
            let folder = all["marketplaces"][from]["source"].as_str()?;
            let plugin = plugin_in(Path::new(folder), name)?;
            let manifest = read(&plugin.join(".codex-plugin/plugin.json"));
            let _ = fs::remove_dir_all(copies(id));
            copy(&plugin, &copies(id).join(manifest["version"].as_str()?));
            table(&mut all, "plugins")
                .insert((*id).to_owned(), serde_json::json!({"enabled": true}));
        }
        ["plugin", "remove", id] => {
            table(&mut all, "plugins").remove(*id);
            let _ = fs::remove_dir_all(copies(id));
        }
        _ => return None,
    }
    write(&file, &all);
    Some(())
}

/// Every file under `dir`, by its path there, with `/` on every system.
fn files(dir: &Path) -> BTreeMap<String, Vec<u8>> {
    fn walk(root: &Path, dir: &Path, all: &mut BTreeMap<String, Vec<u8>>) {
        for path in fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
        {
            if path.is_dir() {
                walk(root, &path, all);
            } else {
                let name = path
                    .strip_prefix(root)
                    .unwrap()
                    .to_str()
                    .unwrap()
                    .replace(std::path::MAIN_SEPARATOR, "/");
                all.insert(name, fs::read(&path).unwrap());
            }
        }
    }
    let mut all = BTreeMap::new();
    walk(dir, dir, &mut all);
    all
}

impl Desk {
    /// A desk where CPersona is set up, with the parts of the plugin its package carries.
    pub fn with_package(name: &str) -> Desk {
        Desk::new(name).packaged()
    }

    /// With the package of a CPersona that is set up.
    pub fn packaged(self) -> Desk {
        let mut d = self;
        d.write("release/cpersona/agent_hooks.py", "print('hook')\n");
        d.write("release/cpersona/skills/memory/SKILL.md", "Use it.\n");
        d.write(
            "release/cpersona/skills/memory/references/more.md",
            "More.\n",
        );
        d.package = Some(d.root.join("release/cpersona"));
        d
    }

    fn plugins_file(&self, id: &str) -> PathBuf {
        match id {
            "code" => self.places.home.join(".claude/settings.json"),
            _ => self.file(id),
        }
    }

    /// The plugins on in an app's settings, by id.
    fn plugins(&self, id: &str) -> Vec<String> {
        let all = read(&self.plugins_file(id));
        let key = if id == "code" {
            "enabledPlugins"
        } else {
            "plugins"
        };
        let on = all[key].as_object().into_iter().flatten();
        on.map(|(id, _)| id.clone()).collect()
    }

    pub fn marketplaces(&self, id: &str) -> Vec<String> {
        let all = read(&self.plugins_file(id));
        let key = match id {
            "code" => "extraKnownMarketplaces",
            _ => "marketplaces",
        };
        let there = all[key].as_object().into_iter().flatten();
        there.map(|(name, _)| name.clone()).collect()
    }

    /// Installs the plugin of CPersona's public marketplace.
    fn public(&self, id: &str) {
        let at = |rel: &str| format!("public/{rel}");
        let listed = r#"{"name":"cpersona","plugins":[{"name":"cpersona","source":"./plugin"}]}"#;
        self.write(&at(".claude-plugin/marketplace.json"), listed);
        for kind in [".claude-plugin", ".codex-plugin"] {
            let manifest = r#"{"name":"cpersona","version":"1"}"#;
            self.write(&at(&format!("plugin/{kind}/plugin.json")), manifest);
        }
        let folder = self.root.join("public");
        let folder = folder.to_str().unwrap();
        let add = ["plugin", "marketplace", "add", folder];
        match id {
            "code" => {
                let file = self.plugins_file(id);
                claude(&file, &add).unwrap();
                let install = ["plugin", "install", PUBLIC, "--scope", "user"];
                claude(&file, &install).unwrap();
            }
            _ => {
                let dir = self.file(id).parent().unwrap().to_owned();
                codex(&dir, &add).unwrap();
                codex(&dir, &["plugin", "add", PUBLIC]).unwrap();
            }
        }
    }

    /// Approves the hooks of the plugin Codex has, all but the last `less`, as the user does
    /// in Codex.
    fn approve(&self, less: usize) {
        let copies = files(&self.places.home.join(".codex/plugins/cache/cpersona-plus"));
        let hooks = copies.keys().find(|f| f.contains("/hooks/codex-")).unwrap();
        let hooks = hooks.rsplit('/').next().unwrap();
        let mut all = read(&self.file("codex"));
        table(&mut all, "hooks");
        let state = table(&mut all["hooks"], "state");
        let every = [
            "session_start:0:0",
            "session_start:1:0",
            "user_prompt_submit:0:0",
        ];
        for hook in &every[..every.len() - less] {
            state.insert(
                format!("{OURS}:hooks/{hooks}:{hook}"),
                serde_json::json!({"trusted_hash": "sha256:0"}),
            );
        }
        write(&self.file("codex"), &all);
    }

    /// The agent_id Claude Code has for a plugin.
    pub fn agent_id(&self, plugin: &str) -> Option<String> {
        let all = read(&self.plugins_file("code"));
        let id = all["pluginConfigs"][plugin]["options"]["agent_id"].as_str();
        id.map(str::to_owned)
    }

    /// Gives a plugin an agent_id, as the user does in Claude Code; None takes it away.
    pub fn set_agent_id(&self, plugin: &str, id: Option<&str>) {
        let file = self.plugins_file("code");
        let mut all = read(&file);
        let set = id.map_or(
            serde_json::json!({}),
            |id| serde_json::json!({"agent_id": id}),
        );
        table(&mut all, "pluginConfigs")
            .insert(plugin.to_owned(), serde_json::json!({"options": set}));
        write(&file, &all);
    }

    /// Connects as the user does who sees the row as it is.
    fn connect_all(&self, id: &str) -> Result<Row, Reason> {
        self.connect_shown(id, self.row(id).plugin)
    }

    /// Connects from a row that showed this plugin.
    fn connect_shown(&self, id: &str, shown: Option<Plugin>) -> Result<Row, Reason> {
        self.with(|c| c.connect(id, shown, None))
            .map_err(|f| f.reason)
    }

    fn disconnect_all(&self, id: &str) -> Result<Row, Reason> {
        self.with(|c| c.disconnect(id)).map_err(|f| f.reason)
    }

    /// Runs each hook of the plugin's files as the app does, with a launcher that says what it
    /// was given. Claude Code starts the program itself, and Codex has a shell do it.
    pub fn run_hooks(&self, id: &str) {
        let all = files(&self.marketplace().join("cpersona/hooks"));
        let of_codex = |name: &String| name.starts_with("codex-");
        let mut of_app = all
            .iter()
            .filter(|(name, _)| of_codex(name) == (id == "codex"));
        let hooks: Json = serde_json::from_slice(of_app.next().unwrap().1).unwrap();
        assert!(of_app.next().is_none(), "{id}: {:?}", all.keys());
        let groups = hooks["hooks"].as_object().unwrap().values();
        let groups = groups.flat_map(|groups| groups.as_array().unwrap());
        let mut events = Vec::new();
        for hook in groups.flat_map(|group| group["hooks"].as_array().unwrap()) {
            let text = |name: &str| hook[name].as_str().unwrap();
            let shells: &[&[&str]] = match (id, cfg!(windows)) {
                ("code", _) => &[&[text("command")]],
                (_, false) => &[&["/bin/sh", "-c", text("command")]],
                // Codex takes the first where there is one, so both have to do.
                (_, true) => &[
                    &["pwsh.exe", "-NoProfile", "-Command", text("commandWindows")],
                    &[
                        "powershell.exe",
                        "-NoProfile",
                        "-Command",
                        text("commandWindows"),
                    ],
                ],
            };
            let args = hook["args"].as_array().into_iter().flatten();
            let args: Vec<&str> = args.map(|arg| arg.as_str().unwrap()).collect();
            for (i, line) in shells.iter().enumerate() {
                let mut command = std::process::Command::new(line[0]);
                let out = match command.args(&line[1..]).args(&args).output() {
                    // Only the second is a part of Windows.
                    Err(_) if i + 1 < shells.len() => continue,
                    out => out.unwrap(),
                };
                let said = String::from_utf8_lossy(&out.stdout).trim().to_owned();
                assert!(out.status.success(), "{id}: {line:?}: {out:?}");
                let event = said
                    .strip_prefix("hook ")
                    .unwrap_or_else(|| panic!("{out:?}"));
                events.push(event.to_owned());
                println!("{id}: ran {event} by {}", line[0]);
            }
        }
        events.sort();
        events.dedup();
        assert_eq!(events, ["compact", "prompt", "session-start"], "{id}");
    }

    /// The commands about plugins that were run.
    fn asked(&self) -> Vec<String> {
        let calls = self.commands();
        let said = calls.iter().map(|c| words(c).join(" "));
        said.filter(|s| s.starts_with("plugin")).collect()
    }
}

/// The state an app's row has once the plugin is installed and nothing was approved.
pub fn installed(id: &str) -> Option<Plugin> {
    Some(match id {
        "code" => Plugin::Installed,
        _ => Plugin::Unapproved,
    })
}

#[test]
fn connecting_installs_the_plugin_after_the_entry_and_disconnecting_removes_it_first() {
    for id in WITH_PLUGIN {
        let d = Desk::with_package(&format!("plugin-round-{id}"));
        assert_eq!(d.row(id).plugin, Some(Plugin::Absent), "{id}");
        let row = d.connect_all(id).unwrap();
        assert!(row.app.ours, "{id}");
        assert_eq!(row.plugin, installed(id), "{id}");
        assert_eq!(row, d.row(id));
        assert_eq!(d.plugins(id), [OURS], "{id}");
        assert_eq!(d.marketplaces(id), ["cpersona-plus"], "{id}");
        let ran = |d: &Desk| -> Vec<String> {
            let calls = d.commands();
            calls.iter().map(|c| words(c)[..2].join(" ")).collect()
        };
        let install = if id == "code" {
            "plugin install"
        } else {
            "plugin add"
        };
        assert_eq!(ran(&d), ["mcp add", "plugin marketplace", install], "{id}");

        // Once more runs nothing.
        assert_eq!(d.connect_all(id).unwrap(), row);
        assert_eq!(ran(&d).len(), 3, "{id}");

        let row = d.disconnect_all(id).unwrap();
        assert_eq!((row.app.ours, row.plugin), (false, Some(Plugin::Absent)));
        assert!(d.plugins(id).is_empty() && d.marketplaces(id).is_empty());
        let remove = match id {
            "code" => "plugin uninstall",
            _ => "plugin remove",
        };
        assert_eq!(ran(&d)[3..], [remove, "plugin marketplace", "mcp remove"]);
        assert!(!d.marketplace().exists(), "{id}: no app has it now");
        assert_eq!(d.disconnect_all(id).unwrap(), row);
        assert_eq!(ran(&d).len(), 6, "{id}");
    }
}

#[test]
fn the_other_apps_get_the_entry_alone_and_no_plugin_is_told_of() {
    for id in ALL {
        if WITH_PLUGIN.contains(&id) {
            continue;
        }
        let d = Desk::with_package(&format!("no-plugin-{id}"));
        let row = d.connect_all(id).unwrap();
        assert_eq!((row.app.ours, row.plugin), (true, None), "{id}");
        assert!(!d.disconnect_all(id).unwrap().app.ours, "{id}");
        assert!(d.asked().is_empty() && !d.marketplace().exists(), "{id}");
    }
}

#[test]
fn a_connected_app_without_the_plugin_gets_it_by_connecting_again() {
    for id in WITH_PLUGIN {
        let d = Desk::with_package(&format!("plugin-later-{id}"));
        d.connect(id).unwrap();
        assert_eq!(d.row(id).plugin, Some(Plugin::Absent), "{id}");
        assert_eq!(d.connect_all(id).unwrap().plugin, installed(id), "{id}");
        let added = d
            .commands()
            .iter()
            .filter(|c| words(c)[..2] == ["mcp", "add"])
            .count();
        assert_eq!(added, 1, "{id}");
    }
}

#[test]
fn the_public_plugin_is_removed_first_and_its_agent_id_is_kept() {
    for id in WITH_PLUGIN {
        let d = Desk::with_package(&format!("public-{id}"));
        d.public(id);
        if id == "code" {
            let file = d.plugins_file(id);
            let mut all = read(&file);
            let set = serde_json::json!({"options": {"agent_id": "my agent"}});
            table(&mut all, "pluginConfigs").insert(PUBLIC.into(), set);
            write(&file, &all);
        }
        assert_eq!(
            d.row(id).plugin,
            Some(Plugin::Other),
            "{id}: it is told before"
        );
        assert_eq!(d.connect_all(id).unwrap().plugin, installed(id), "{id}");
        assert_eq!(d.plugins(id), [OURS], "{id}");
        // The marketplace itself is the user's.
        assert_eq!(d.marketplaces(id), ["cpersona", "cpersona-plus"], "{id}");
        let add = format!("plugin marketplace add {}", d.marketplace().display());
        let then = match id {
            "code" => [
                "plugin uninstall cpersona@cpersona --scope user",
                "plugin install cpersona@cpersona-plus --scope user --config agent_id=my agent",
            ],
            _ => [
                "plugin remove cpersona@cpersona",
                "plugin add cpersona@cpersona-plus",
            ],
        };
        assert_eq!(d.asked(), [add.as_str(), then[0], then[1]], "{id}");
        if id == "code" {
            let all = read(&d.plugins_file(id));
            assert_eq!(
                all["pluginConfigs"][OURS]["options"]["agent_id"],
                "my agent"
            );
            assert!(all["pluginConfigs"][PUBLIC].is_null());
        }

        // It is not put back, and only the app's own goes.
        d.public(id);
        d.disconnect_all(id).unwrap();
        assert_eq!(d.plugins(id), [PUBLIC], "{id}");
    }
}

#[test]
fn another_plugin_that_the_row_did_not_show_is_not_removed() {
    for id in WITH_PLUGIN {
        for shown in [None, Some(Plugin::Absent)] {
            let d = Desk::with_package(&format!("public-not-shown-{id}"));
            d.public(id);
            assert_eq!(d.connect_shown(id, shown), Err(Reason::Plugin), "{id}");
            assert_eq!(d.plugins(id), [PUBLIC], "{id}: {shown:?}");
            // The row shows it now, and that connecting again removes it.
            let row = d.row(id);
            assert_eq!((row.app.ours, row.plugin), (true, Some(Plugin::Other)));
            assert_eq!(d.connect_all(id).unwrap().plugin, installed(id), "{id}");
            assert_eq!(d.plugins(id), [OURS], "{id}: {shown:?}");
        }
    }
}

/// Claude Code drops the id with the plugin it was given to, so each way a plugin of either
/// marketplace goes and one comes later has to bring it back.
#[test]
fn an_agent_id_outlives_every_removal_of_the_plugin_it_was_given_to() {
    let connected = |name: &str| {
        let d = Desk::with_package(name);
        d.connect_all("code").unwrap();
        d.set_agent_id(OURS, Some("my agent"));
        d
    };
    let kept = |d: &Desk| {
        let row = d.connect_all("code").unwrap();
        assert_eq!(row.plugin, Some(Plugin::Installed));
        assert_eq!(d.agent_id(OURS).as_deref(), Some("my agent"));
        // The settings alone tell it from here on.
        assert!(!d.root.join("code-agent-id").exists());
    };

    // Disconnected and connected again, more than once.
    let d = connected("agent-id-round");
    for _ in 0..2 {
        d.disconnect_all("code").unwrap();
        assert_eq!(d.agent_id(OURS), None);
        kept(&d);
    }

    // The plugin went, and the rest of disconnecting did not work the first time.
    let d = connected("agent-id-disconnect-stops");
    *d.fake.refuses.borrow_mut() = vec!["plugin marketplace remove"];
    assert_eq!(d.disconnect_all("code"), Err(Reason::Plugin));
    d.fake.refuses.borrow_mut().clear();
    d.disconnect_all("code").unwrap();
    kept(&d);

    // The public plugin went, and this one could not be installed, more than once.
    let d = Desk::with_package("agent-id-install-stops");
    d.public("code");
    d.set_agent_id(PUBLIC, Some("my agent"));
    *d.fake.refuses.borrow_mut() = vec!["plugin install"];
    for _ in 0..2 {
        assert_eq!(d.connect_all("code"), Err(Reason::Plugin));
        assert_eq!((d.agent_id(PUBLIC), d.agent_id(OURS)), (None, None));
    }
    d.fake.refuses.borrow_mut().clear();
    kept(&d);

    // The marketplace's folder is another now: the plugin goes with the old one.
    let d = connected("agent-id-moved");
    let file = d.plugins_file("code");
    let mut all = read(&file);
    all["extraKnownMarketplaces"]["cpersona-plus"]["source"]["path"] = "/old".into();
    write(&file, &all);
    *d.fake.refuses.borrow_mut() = vec!["plugin install"];
    assert_eq!(d.connect_all("code"), Err(Reason::Plugin));
    d.fake.refuses.borrow_mut().clear();
    kept(&d);
}

#[test]
fn an_agent_id_the_user_took_away_or_changed_does_not_come_back() {
    let d = Desk::with_package("agent-id-changed");
    d.public("code");
    d.set_agent_id(PUBLIC, Some("the first"));
    d.connect_all("code").unwrap();
    assert_eq!(d.agent_id(OURS).as_deref(), Some("the first"));
    for id in [Some("the second"), None] {
        d.set_agent_id(OURS, id);
        d.disconnect_all("code").unwrap();
        d.connect_all("code").unwrap();
        assert_eq!(d.agent_id(OURS).as_deref(), id);
    }
}

/// A plugin that is there without an id was used without one, whatever was noted before.
#[test]
fn a_noted_agent_id_is_not_given_in_place_of_a_plugin_that_has_none() {
    let without = |d: &Desk| {
        assert!(d.root.join("code-agent-id").exists());
        assert_eq!(
            d.connect_all("code").unwrap().plugin,
            Some(Plugin::Installed)
        );
        assert_eq!(d.plugins("code"), [OURS]);
        assert_eq!(d.agent_id(OURS), None);
    };

    // The public plugin came after disconnecting.
    let d = Desk::with_package("agent-id-public-since");
    d.connect_all("code").unwrap();
    d.set_agent_id(OURS, Some("old id"));
    d.disconnect_all("code").unwrap();
    d.public("code");
    without(&d);

    // Connecting stopped before the public plugin went, and the user took its id away.
    let d = Desk::with_package("agent-id-cleared-since");
    d.public("code");
    d.set_agent_id(PUBLIC, Some("old id"));
    *d.fake.refuses.borrow_mut() = vec!["plugin marketplace add"];
    assert_eq!(d.connect_all("code"), Err(Reason::Plugin));
    assert_eq!(d.agent_id(PUBLIC).as_deref(), Some("old id"));
    d.fake.refuses.borrow_mut().clear();
    d.set_agent_id(PUBLIC, None);
    without(&d);

    // Disconnecting stopped before the app's own went, and the user took its id away.
    let d = Desk::with_package("agent-id-cleared-while-ours");
    d.connect_all("code").unwrap();
    d.set_agent_id(OURS, Some("old id"));
    *d.fake.refuses.borrow_mut() = vec!["plugin uninstall", "plugin marketplace remove"];
    assert_eq!(d.disconnect_all("code"), Err(Reason::Plugin));
    d.fake.refuses.borrow_mut().clear();
    assert!(d.root.join("code-agent-id").exists());
    d.set_agent_id(OURS, None);
    d.disconnect_all("code").unwrap();
    assert!(!d.root.join("code-agent-id").exists());
    d.connect_all("code").unwrap();
    assert_eq!(d.agent_id(OURS), None);
}

/// One that is off reminds no agent, so its lack of an id says nothing.
#[test]
fn a_plugin_that_is_off_takes_no_noted_agent_id_away() {
    let d = Desk::with_package("agent-id-public-off");
    d.public("code");
    let file = d.plugins_file("code");
    let mut all = read(&file);
    table(&mut all, "enabledPlugins").insert(PUBLIC.into(), false.into());
    write(&file, &all);
    d.connect_all("code").unwrap();
    d.set_agent_id(OURS, Some("my agent"));
    d.disconnect_all("code").unwrap();
    d.connect_all("code").unwrap();
    assert_eq!(d.agent_id(OURS).as_deref(), Some("my agent"));
    assert_eq!(d.plugins("code"), [PUBLIC, OURS]);
}

#[test]
fn a_plugin_whose_agent_id_cannot_be_kept_is_not_removed() {
    let d = Desk::with_package("agent-id-no-room");
    d.public("code");
    d.set_agent_id(PUBLIC, Some("my agent"));
    // A folder where the note should be.
    fs::create_dir_all(d.root.join("code-agent-id/x")).unwrap();
    assert_eq!(d.connect_all("code"), Err(Reason::Plugin));
    assert_eq!(d.agent_id(PUBLIC).as_deref(), Some("my agent"));
    fs::remove_dir_all(d.root.join("code-agent-id")).unwrap();
    d.connect_all("code").unwrap();
    fs::create_dir_all(d.root.join("code-agent-id/x")).unwrap();
    assert_eq!(d.disconnect_all("code"), Err(Reason::NoCopy));
    assert_eq!(d.agent_id(OURS).as_deref(), Some("my agent"));
    assert!(d.row("code").app.ours);
    // Nor is one without an id, while an earlier one's cannot be cleared.
    d.set_agent_id(OURS, None);
    assert_eq!(d.disconnect_all("code"), Err(Reason::NoCopy));
    assert_eq!(d.row("code").plugin, Some(Plugin::Installed));
}

#[test]
fn a_plugin_of_the_same_name_the_user_turned_off_is_left_alone() {
    let d = Desk::with_package("public-off");
    d.public("code");
    let file = d.plugins_file("code");
    let mut all = read(&file);
    table(&mut all, "enabledPlugins").insert(PUBLIC.into(), false.into());
    table(&mut all, "enabledPlugins").insert("cpersona-extra@cpersona".into(), true.into());
    write(&file, &all);
    assert_eq!(d.row("code").plugin, Some(Plugin::Absent));
    assert_eq!(
        d.connect_all("code").unwrap().plugin,
        Some(Plugin::Installed)
    );
    assert_eq!(d.plugins("code"), ["cpersona-extra@cpersona", PUBLIC, OURS]);
}

/// What each stop leaves, by the table in `plugin.rs`: the entry is there, the row says what
/// the plugin is, and trying again finishes.
#[test]
fn a_plugin_that_cannot_be_installed_leaves_the_connection_and_says_so() {
    for id in WITH_PLUGIN {
        let (install, remove) = match id {
            "code" => ("plugin install", "plugin uninstall"),
            _ => ("plugin add", "plugin remove"),
        };
        for (stops, public, left) in [
            ("plugin marketplace add", false, Plugin::Absent),
            // The public plugin is not touched before this one can be installed.
            ("plugin marketplace add", true, Plugin::Other),
            (remove, true, Plugin::Other),
            (install, false, Plugin::Absent),
            (install, true, Plugin::Absent),
        ] {
            let d = Desk::with_package(&format!("plugin-stops-{id}"));
            if public {
                d.public(id);
            }
            *d.fake.refuses.borrow_mut() = vec![stops];
            assert_eq!(d.connect_all(id), Err(Reason::Plugin), "{id}: {stops}");
            let row = d.row(id);
            assert!(row.app.ours, "{id}: {stops}");
            assert_eq!(row.plugin, Some(left), "{id}: {stops}");
            assert!(!d.plugins(id).contains(&OURS.to_owned()), "{id}: {stops}");
            d.fake.refuses.borrow_mut().clear();
            assert_eq!(d.connect_all(id).unwrap().plugin, installed(id), "{id}");
            assert_eq!(d.plugins(id), [OURS], "{id}: {stops}");
        }
    }
}

#[test]
fn a_release_without_the_plugins_parts_installs_none_and_leaves_the_connection() {
    for gone in ["agent_hooks.py", "skills"] {
        let d = Desk::with_package("no-parts");
        d.public("code");
        let part = d.root.join("release/cpersona").join(gone);
        fs::remove_file(&part)
            .or_else(|_| fs::remove_dir_all(&part))
            .unwrap();
        assert_eq!(d.connect_all("code"), Err(Reason::Plugin), "{gone}");
        assert!(d.row("code").app.ours, "{gone}");
        assert_eq!(d.plugins("code"), [PUBLIC], "{gone}");
        assert!(d.asked().is_empty(), "{gone}");
    }
}

#[test]
fn an_entry_that_was_not_added_is_followed_by_no_plugin() {
    let d = Desk::with_package("plugin-not-begun");
    d.fake.behaves.set(Behaves::Fails);
    assert_eq!(d.connect_all("code"), Err(Reason::Failed));
    d.fake.behaves.set(Behaves::Works);
    d.settings(
        "codex",
        serde_json::json!({"memory": uvx(serde_json::json!({}))}),
    );
    assert_eq!(d.connect_all("codex"), Err(Reason::OtherInstall));
    assert!(d.asked().is_empty() && !d.marketplace().exists());
}

#[test]
fn a_plugin_that_cannot_be_removed_keeps_the_entry_and_its_files() {
    for id in WITH_PLUGIN {
        let remove = if id == "code" {
            "plugin uninstall"
        } else {
            "plugin remove"
        };
        for stops in [
            vec![remove, "plugin marketplace remove"],
            vec!["plugin marketplace remove"],
        ] {
            let d = Desk::with_package(&format!("plugin-stays-{id}"));
            d.connect_all(id).unwrap();
            *d.fake.refuses.borrow_mut() = stops.clone();
            assert_eq!(d.disconnect_all(id), Err(Reason::Plugin), "{id}: {stops:?}");
            assert!(d.row(id).app.ours, "{id}: {stops:?}");
            assert!(d.marketplace().exists(), "{id}: {stops:?}");
            d.fake.refuses.borrow_mut().clear();
            let row = d.disconnect_all(id).unwrap();
            assert_eq!((row.app.ours, row.plugin), (false, Some(Plugin::Absent)));
            assert!(d.marketplaces(id).is_empty(), "{id}: {stops:?}");
        }
    }
}

#[test]
fn a_plugin_left_without_the_entry_is_removed_by_disconnecting() {
    for id in WITH_PLUGIN {
        let d = Desk::with_package(&format!("plugin-alone-{id}"));
        d.connect_all(id).unwrap();
        d.disconnect(id).unwrap();
        assert_eq!(d.row(id).plugin, installed(id), "{id}");
        assert_eq!(
            d.disconnect_all(id).unwrap().plugin,
            Some(Plugin::Absent),
            "{id}"
        );
    }
}

#[test]
fn the_files_stay_as_they_are_until_no_app_has_the_plugin() {
    let mut d = Desk::with_package("files");
    d.connect_all("codex").unwrap();
    d.approve(0);
    assert_eq!(d.row("codex").plugin, Some(Plugin::Installed));
    let written = files(&d.marketplace());

    // CPersona is updated: another release, with another skill.
    d.write("release-2/cpersona/agent_hooks.py", "print('new')\n");
    d.write(
        "release-2/cpersona/skills/memory/SKILL.md",
        "Use it more.\n",
    );
    d.package = Some(d.root.join("release-2/cpersona"));
    d.connect_all("codex").unwrap();
    d.connect_all("code").unwrap();
    assert_eq!(files(&d.marketplace()), written);
    assert_eq!(
        d.row("codex").plugin,
        Some(Plugin::Installed),
        "approved still"
    );

    d.disconnect_all("code").unwrap();
    assert_eq!(files(&d.marketplace()), written, "Codex has it still");
    d.disconnect_all("codex").unwrap();
    assert!(!d.marketplace().exists());

    // The approval Codex kept is of other files than the ones that come now.
    d.connect_all("codex").unwrap();
    assert_ne!(files(&d.marketplace()), written);
    assert_eq!(d.row("codex").plugin, Some(Plugin::Unapproved));
    d.approve(0);
    assert_eq!(d.row("codex").plugin, Some(Plugin::Installed));
}

#[test]
fn codex_waits_until_every_hook_is_approved() {
    let d = Desk::with_package("approval");
    d.connect_all("codex").unwrap();
    d.approve(1);
    assert_eq!(d.row("codex").plugin, Some(Plugin::Unapproved));
    d.approve(0);
    assert_eq!(d.row("codex").plugin, Some(Plugin::Installed));

    // One the user turned off waits for nothing.
    let mut all = read(&d.file("codex"));
    all.as_object_mut().unwrap().remove("hooks");
    all["plugins"][OURS]["enabled"] = false.into();
    write(&d.file("codex"), &all);
    assert_eq!(d.row("codex").plugin, Some(Plugin::Installed));
}

#[test]
fn codex_has_no_plugin_while_its_copy_is_missing_or_of_other_files() {
    let d = Desk::with_package("copy");
    d.connect_all("codex").unwrap();
    d.approve(0);
    let manifest = read(&d.marketplace().join("cpersona/.codex-plugin/plugin.json"));
    let part = |name: &str| manifest[name].as_str().unwrap().to_owned();
    let copies = d.places.codex_dir().join("plugins/cache/cpersona-plus");
    let copy = copies
        .join("cpersona")
        .join(part("version"))
        .join(part("hooks"));
    assert!(copy.is_file());
    let other = copy.with_file_name("codex-0000000000000000.json");
    fs::rename(&copy, &other).unwrap();
    assert_eq!(d.row("codex").plugin, Some(Plugin::Absent));
    fs::rename(&other, &copy).unwrap();
    assert_eq!(d.row("codex").plugin, Some(Plugin::Installed));
    fs::remove_dir_all(&copies).unwrap();
    assert_eq!(d.row("codex").plugin, Some(Plugin::Absent));
}

#[test]
fn hooks_that_start_another_launcher_are_no_plugin_and_connecting_writes_them_anew() {
    for id in WITH_PLUGIN {
        let mut d = Desk::with_package(&format!("moved-{id}"));
        d.connect_all(id).unwrap();
        // The home folder was renamed: the launcher and the marketplace are elsewhere, and
        // the settings name the old ones.
        let old = d.marketplace();
        let launcher = d.places.home.join("Library/moved/app/bin/cpersona");
        d.places.launcher = Some(launcher.clone());
        with_servers(&d.file(id), |all| all.clear());
        assert_eq!(d.row(id).plugin, Some(Plugin::Absent), "{id}");
        assert_eq!(d.connect_all(id).unwrap().plugin, installed(id), "{id}");
        let hooks = String::from_utf8(files(&old)["cpersona/hooks/hooks.json"].clone()).unwrap();
        let named = Json::from(launcher.to_str().unwrap()).to_string();
        assert!(hooks.contains(&named), "{id}: {hooks}");

        let name = |folder: &str| {
            let file = d.plugins_file(id);
            let mut all = read(&file);
            match id {
                "code" => {
                    all["extraKnownMarketplaces"]["cpersona-plus"]["source"]["path"] = folder.into()
                }
                _ => all["marketplaces"]["cpersona-plus"]["source"] = folder.into(),
            }
            write(&file, &all);
        };
        // The settings name this folder in another way.
        #[cfg(unix)]
        {
            let link = d.root.join("link");
            std::os::unix::fs::symlink(&d.root, &link).unwrap();
            name(link.join("marketplace").to_str().unwrap());
            assert_eq!(d.row(id).plugin, installed(id), "{id}");
            fs::remove_file(link).unwrap();
        }
        // They name a marketplace of ours in another folder.
        name(&whole("/old"));
        assert_eq!(d.row(id).plugin, Some(Plugin::Absent), "{id}");
        assert_eq!(d.connect_all(id).unwrap().plugin, installed(id), "{id}");
    }
}

#[test]
fn claude_codes_plugin_settings_are_copied_before_each_change() {
    let d = Desk::with_package("plugin-copies");
    let before = r#"{"model": "x"}"#;
    d.write("home/.claude/settings.json", before);
    d.connect_all("code").unwrap();
    let kept: Vec<_> = d.kept();
    let of_plugins: Vec<_> = kept
        .iter()
        .filter(|(n, _)| n.starts_with("code-plugins-"))
        .collect();
    assert_eq!(of_plugins.len(), 2, "one for each command: {kept:?}");
    assert_eq!(of_plugins[0].1, before.as_bytes());
    assert_eq!(read(&d.plugins_file("code"))["model"], "x");

    // A copy that cannot be made stops the change.
    let d = Desk::with_package("plugin-no-copies");
    d.write("home/.claude/settings.json", before);
    d.connect("code").unwrap();
    let _ = fs::remove_dir_all(d.copies());
    d.write("copies", "a file where the folder should be");
    assert_eq!(d.connect_all("code"), Err(Reason::Plugin));
    assert_eq!(fs::read_to_string(d.plugins_file("code")).unwrap(), before);
}

#[test]
fn plugin_settings_that_cannot_be_read_tell_nothing_and_are_not_changed() {
    let d = Desk::with_package("plugin-unreadable");
    let file = d.write("home/.claude/settings.json", "{ // a comment\n}");
    assert_eq!(d.row("code").plugin, None);
    assert_eq!(d.connect_all("code"), Err(Reason::Plugin));
    let row = d.row("code");
    assert_eq!((row.app.ours, row.plugin), (true, None));
    assert_eq!(fs::read_to_string(&file).unwrap(), "{ // a comment\n}");
    assert!(d.asked().is_empty());
}

/// Claude Code turns every plugin off while it cannot read these settings, and does not
/// remove one.
#[test]
fn disconnecting_goes_on_without_the_plugin_settings_only_where_no_plugin_can_be() {
    let unreadable = "{ // a comment\n}";
    // The app never installed one.
    let d = Desk::with_package("plugin-unreadable-none");
    let file = d.write("home/.claude/settings.json", unreadable);
    assert_eq!(d.connect_all("code"), Err(Reason::Plugin));
    assert!(d.row("code").app.ours);
    assert!(!d.disconnect_all("code").unwrap().app.ours);
    assert_eq!(fs::read_to_string(&file).unwrap(), unreadable);
    assert!(d.asked().is_empty());

    // It has one there.
    let d = Desk::with_package("plugin-unreadable-one");
    d.connect_all("code").unwrap();
    let asked = d.asked().len();
    d.write("home/.claude/settings.json", unreadable);
    assert_eq!(d.disconnect_all("code"), Err(Reason::PluginSettings));
    assert!(d.row("code").app.ours && d.marketplace().exists());
    assert_eq!(d.asked().len(), asked);

    // Codex has the one file for both.
    let d = Desk::with_package("plugin-unreadable-codex");
    d.connect_all("codex").unwrap();
    d.write("home/.codex/config.toml", "[");
    assert_eq!(d.disconnect_all("codex"), Err(Reason::Unreadable));
}

/// A command about the plugin that hangs holds the marketplace until it is stopped.
#[test]
fn only_an_app_that_takes_a_plugin_waits_for_the_marketplace_to_be_disconnected() {
    let turn = marketplace_turn();
    let disconnected = |id: &'static str| {
        let (tell, told) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let d = Desk::with_package(&format!("plugin-turn-{id}"));
            d.connect(id).unwrap();
            let _ = tell.send(d.disconnect_all(id).map(|row| row.app.ours));
        });
        told
    };
    for id in ALL.into_iter().filter(|id| !WITH_PLUGIN.contains(id)) {
        let done = disconnected(id).recv_timeout(Duration::from_secs(10));
        assert_eq!(done, Ok(Ok(false)), "{id}");
    }
    let waits = WITH_PLUGIN.map(disconnected);
    std::thread::sleep(Duration::from_millis(500));
    for told in &waits {
        assert!(told.try_recv().is_err());
    }
    drop(turn);
    for told in waits {
        assert_eq!(told.recv_timeout(Duration::from_secs(60)), Ok(Ok(false)));
    }
}

#[test]
fn settings_with_a_byte_order_mark_are_read_as_claude_code_reads_them() {
    let d = Desk::with_package("plugin-bom");
    d.connect_all("code").unwrap();
    let file = d.plugins_file("code");
    let text = fs::read_to_string(&file).unwrap();
    fs::write(&file, format!("\u{feff}{text}")).unwrap();
    assert_eq!(d.row("code").plugin, Some(Plugin::Installed));
    fs::write(&file, "\u{feff}").unwrap();
    assert_eq!(d.row("code").plugin, Some(Plugin::Absent));
}

#[test]
fn nothing_is_removed_on_a_system_whose_places_were_not_confirmed() {
    for id in WITH_PLUGIN {
        let mut d = Desk::with_package(&format!("plugin-unconfirmed-{id}"));
        d.connect_all(id).unwrap();
        let ran = d.commands().len();
        d.places.confirmed = false;
        assert_eq!(d.disconnect_all(id), Err(Reason::Unsupported), "{id}");
        assert_eq!(d.commands().len(), ran, "{id}");
        assert_eq!(d.plugins(id), [OURS], "{id}");
    }
}

#[test]
fn a_connected_app_gets_no_plugin_before_cpersona_is_set_up() {
    let mut d = Desk::with_package("plugin-not-set-up");
    d.connect("code").unwrap();
    d.set_up = false;
    assert_eq!(d.connect_all("code"), Err(Reason::NotSetUp));
    assert!(d.asked().is_empty());
}

#[test]
fn the_hooks_start_the_launcher_by_its_path_in_the_form_each_app_takes() {
    let mut d = Desk::with_package("hooks");
    let launcher = d.places.home.join("it's a home/bin/cpersona");
    d.places.launcher = Some(launcher.clone());
    d.connect_all("code").unwrap();
    let all = files(&d.marketplace());
    let json = |name: &str| -> Json { serde_json::from_slice(&all[name]).unwrap() };

    let events = |hooks: &Json| -> Vec<(String, Json, Json)> {
        let mut found = Vec::new();
        for (event, groups) in hooks["hooks"].as_object().unwrap() {
            for group in groups.as_array().unwrap() {
                assert_eq!(group["hooks"].as_array().unwrap().len(), 1);
                let hook = group["hooks"][0].clone();
                assert_eq!(
                    (&hook["type"], &hook["timeout"]),
                    (&"command".into(), &5.into())
                );
                found.push((event.clone(), group["matcher"].clone(), hook));
            }
        }
        found
    };
    let expected = [
        ("SessionStart", Json::from("startup|clear"), "session-start"),
        ("SessionStart", Json::from("compact"), "compact"),
        ("UserPromptSubmit", Json::Null, "prompt"),
    ];
    let for_claude = events(&json("cpersona/hooks/hooks.json"));
    let manifest = json("cpersona/.codex-plugin/plugin.json");
    let codex = manifest["hooks"]
        .as_str()
        .unwrap()
        .strip_prefix("./")
        .unwrap();
    let for_codex = events(&json(&format!("cpersona/{codex}")));
    assert_eq!((for_claude.len(), for_codex.len()), (3, 3));
    for (i, (event, matcher, word)) in expected.into_iter().enumerate() {
        let (e, m, hook) = &for_claude[i];
        assert_eq!((e.as_str(), m), (event, &matcher));
        assert_eq!(hook["command"], launcher.to_str().unwrap());
        assert_eq!(hook["args"], serde_json::json!(["hook", word]));
        let (e, m, hook) = &for_codex[i];
        assert_eq!((e.as_str(), m), (event, &matcher));
        assert!(hook["args"].is_null());
        let quoted = launcher.to_str().unwrap().replace('\'', r"'\''");
        assert_eq!(hook["command"], format!("'{quoted}' hook {word}"));
        let quoted = launcher.to_str().unwrap().replace('\'', "''");
        assert_eq!(hook["commandWindows"], format!("& '{quoted}' hook {word}"));
    }

    // The skills are the release's, byte for byte.
    assert_eq!(all["cpersona/skills/memory/SKILL.md"], b"Use it.\n");
    assert_eq!(all["cpersona/skills/memory/references/more.md"], b"More.\n");
    for manifest in [".claude-plugin", ".codex-plugin"] {
        let manifest = json(&format!("cpersona/{manifest}/plugin.json"));
        assert_eq!(
            (&manifest["name"], &manifest["version"]),
            (&"cpersona".into(), &"2.7.0".into())
        );
    }
}

#[test]
fn a_plain_windows_path_is_written_for_either_shell() {
    let path = r"C:\Users\Name\AppData\Local\dev.cloto.cpersona-plus\bin\cpersona.exe";
    assert_eq!(super::super::plugin::quoted_on_windows(path), path);
    assert_eq!(
        super::super::plugin::quoted_on_windows(r"C:\Users\A B\cpersona.exe"),
        r"& 'C:\Users\A B\cpersona.exe'"
    );
    // PowerShell takes each of these for the end of the text, unless there are two.
    assert_eq!(
        super::super::plugin::quoted_on_windows("C:\\O\u{2019}Neil 'x'\u{201b}"),
        "& 'C:\\O\u{2019}\u{2019}Neil ''x''\u{201b}\u{201b}'"
    );
}

#[test]
fn a_marketplace_that_cannot_be_written_anew_stays_as_it_was() {
    let mut d = Desk::with_package("marketplace-stays");
    d.connect_all("code").unwrap();
    let before = files(&d.marketplace());
    assert!(before.contains_key("cpersona/hooks/hooks.json"));
    // The launcher moved, so the hooks have to be written anew.
    d.places.launcher = Some(d.places.home.join("moved/cpersona"));
    with_servers(&d.file("code"), |all| all.clear());
    let blocked = d.write("marketplace.new", "a file where the folder should be");
    assert!(d.connect_all("code").is_err());
    assert_eq!(files(&d.marketplace()), before);
    fs::remove_file(blocked).unwrap();
    d.connect_all("code").unwrap();
    assert_ne!(files(&d.marketplace()), before);
    let left = fs::read_dir(&d.root).unwrap().flatten();
    let mut left = left.map(|e| e.file_name().into_string().unwrap());
    assert!(!left.any(|name| name.starts_with("marketplace.")));
}

/// As when a program has a file of it open on Windows: a part that stayed under its name
/// would be taken for all of it.
#[cfg(unix)]
#[test]
fn a_marketplace_that_cannot_be_removed_whole_is_written_whole_the_next_time() {
    use std::os::unix::fs::PermissionsExt;
    for id in WITH_PLUGIN {
        let d = Desk::with_package(&format!("marketplace-part-{id}"));
        d.connect_all(id).unwrap();
        let before = files(&d.marketplace());
        let stuck = "cpersona/skills/memory/references";
        let may_remove = |folder: &Path, mode| {
            fs::set_permissions(folder.join(stuck), fs::Permissions::from_mode(mode)).unwrap();
        };
        may_remove(&d.marketplace(), 0o555);
        let row = d.disconnect_all(id).unwrap();
        assert_eq!((row.app.ours, row.plugin), (false, Some(Plugin::Absent)));
        assert!(!d.marketplace().exists(), "{id}");
        let row = d.connect_all(id).unwrap();
        assert_eq!(row.plugin, installed(id), "{id}");
        assert_eq!(files(&d.marketplace()), before, "{id}");
        let old = d.root.join("marketplace.old");
        may_remove(&old, 0o755);
        // What was left of it goes the next time.
        d.disconnect_all(id).unwrap();
        assert!(!old.exists() && !d.marketplace().exists(), "{id}");
    }
}

#[test]
fn a_row_tells_the_plugin_in_the_words_the_screen_reads() {
    for (plugin, word) in [
        (Plugin::Absent, "absent"),
        (Plugin::Other, "other"),
        (Plugin::Unapproved, "unapproved"),
        (Plugin::Installed, "installed"),
    ] {
        assert_eq!(serde_json::to_value(plugin).unwrap(), word);
        // The screen says it back when it connects.
        assert_eq!(
            serde_json::from_value::<Plugin>(word.into()).unwrap(),
            plugin
        );
    }
    for (reason, word) in [
        (Reason::Plugin, "plugin"),
        (Reason::PluginSettings, "plugin_settings"),
    ] {
        assert_eq!(serde_json::to_value(reason).unwrap(), word);
    }
}
