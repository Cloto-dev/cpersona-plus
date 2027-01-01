//! CPersona's plugin for Claude Code and Codex: hooks that remind an agent to use its
//! memory at the right moments, and the skills that say how. Without it an agent has the
//! tools and no habit of using them.
//!
//! The app keeps a marketplace of its own ([`MARKETPLACE`]) in its data folder and has each
//! AI app install the plugin from it with that app's own command. It never writes in an AI
//! app's plugin folders. The plugin holds the skills of the CPersona that is set up, and
//! hooks that run `<launcher> hook <event>`, so the text of the reminders is CPersona's too
//! and follows its version.
//!
//! The marketplace's files are written once and then left alone, also when CPersona is
//! updated: Codex runs a plugin's hooks only after the user approved them, and asks again
//! when any file of the plugin changed, a skill's included. They are written anew only
//! when they start another launcher than this one. The name of Codex's hooks file holds a
//! fingerprint of them all, and Codex keeps an approval by that name, so an approval that
//! is there is one of these very files.
//!
//! The same rule as for the entry covers whatever a command does: afterwards the settings
//! are read again, and they alone decide. The order of the steps makes every stop safe:
//!
//! | Stops at | What is there | The row |
//! | --- | --- | --- |
//! | the entry | nothing new | not connected; the plugin is not begun |
//! | the marketplace's files, or adding it | the entry; another plugin stays | connected, without the plugin |
//! | removing the other plugin | the entry and the other plugin | connected, with the other one |
//! | installing | the entry | connected, without the plugin |
//! | removing the plugin | the entry and the plugin | connected still, so it can be tried again |
//!
//! So a plugin is never there without the entry by the app's doing: its hooks would send
//! the agent to tools it does not have.
//!
//! Another marketplace's plugin is removed only when the screen showed that there is one,
//! as it says there that connecting removes it. One that came since stops the change
//! before that step.
//!
//! Claude Code keeps the agent_id a user gave a plugin with that plugin, and drops it when
//! the plugin goes, or its marketplace. The agent's memories are kept under that id, so
//! whatever removes a plugin here first notes its id in a file of the app's own
//! ([`Connector::agent_id_note`]), and every install brings it. The note speaks only for a
//! plugin that is gone: it goes once the settings hold the id again, and a plugin that is
//! there without an id clears it, as the agent was used without one since.

use std::sync::MutexGuard;

use sha2::{Digest, Sha256};

use super::*;
use crate::provision::sh_quoted;

/// The marketplace CPersona+ keeps, and the plugin in it. CPersona's public marketplace is
/// named `cpersona`, with a plugin of the same name.
const MARKETPLACE: &str = "cpersona-plus";
const PLUGIN: &str = "cpersona";
/// How long a hook may take, in seconds, as in the public plugin.
const HOOK_LIMIT: u32 = 5;

/// CPersona's plugin in an AI app that takes one.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Plugin {
    Absent,
    /// The plugin of the same name from another marketplace is on. Adding CPersona+'s
    /// removes it, as both would remind the agent.
    Other,
    /// It is installed, and the AI app waits for the user to approve its hooks.
    Unapproved,
    Installed,
}

/// What an AI app's settings say of plugins.
struct Said {
    /// The marketplaces CPersona's plugin is installed from, and whether it is on.
    from: Vec<(String, bool)>,
    /// The folder of the marketplace that has CPersona+'s name, as the settings spell it.
    marketplace: Option<String>,
    settings: Json,
}

impl Said {
    fn of(id: &str, settings: Json) -> Said {
        let (plugins, marketplace) = match id {
            "code" => (
                "enabledPlugins",
                ["extraKnownMarketplaces", MARKETPLACE, "source", "path"].as_slice(),
            ),
            _ => (
                "plugins",
                ["marketplaces", MARKETPLACE, "source"].as_slice(),
            ),
        };
        let from = settings[plugins]
            .as_object()
            .into_iter()
            .flatten()
            .filter_map(|(id, on)| {
                let from = id.strip_prefix(PLUGIN)?.strip_prefix('@')?;
                let on = on.get("enabled").unwrap_or(on);
                Some((from.to_owned(), on != &Json::Bool(false)))
            })
            .collect();
        let folder = marketplace.iter().fold(&settings, |at, name| &at[*name]);
        Said {
            from,
            marketplace: folder.as_str().map(str::to_owned),
            settings,
        }
    }

    /// Whether CPersona+'s own plugin is on; None when it is not installed.
    fn ours(&self) -> Option<bool> {
        let mut from = self.from.iter();
        from.find(|(from, _)| from == MARKETPLACE)
            .map(|(_, on)| *on)
    }

    /// The other marketplaces whose plugin is on.
    fn others(&self) -> impl Iterator<Item = &str> {
        let others = self.from.iter();
        others
            .filter(|(from, on)| *on && from != MARKETPLACE)
            .map(|(from, _)| from.as_str())
    }

    /// The agent_id the user gave a plugin that is there, in Claude Code: another
    /// marketplace's, else CPersona+'s own.
    fn agent_id(&self) -> Option<&str> {
        let ours = self.ours().map(|_| MARKETPLACE);
        self.others().chain(ours).find_map(|from| {
            let options = &self.settings["pluginConfigs"][plugin_id(from)]["options"];
            options["agent_id"].as_str().filter(|id| !id.is_empty())
        })
    }

    /// Whether the user approved each hook of the file `hooks`, as Codex keeps it.
    fn approved(&self, hooks: &str) -> bool {
        let state = &self.settings["hooks"]["state"];
        [
            "session_start:0:0",
            "session_start:1:0",
            "user_prompt_submit:0:0",
        ]
        .iter()
        .all(|hook| {
            let key = format!("{PLUGIN}@{MARKETPLACE}:hooks/{hooks}:{hook}");
            state[key]["trusted_hash"].is_string()
        })
    }
}

fn plugin_id(from: &str) -> String {
    format!("{PLUGIN}@{from}")
}

fn words(list: &[&str]) -> Vec<OsString> {
    list.iter().map(OsString::from).collect()
}

/// The marketplace's folder is one, and more than one row can be changed at a time.
pub(super) fn marketplace_turn() -> MutexGuard<'static, ()> {
    static TURN: Mutex<()> = Mutex::new(());
    TURN.lock().unwrap_or_else(|e| e.into_inner())
}

impl Connector<'_> {
    /// CPersona's plugin in the app; None for an app that takes none, and when its settings
    /// cannot be read.
    pub(super) fn plugin(&self, app: &App) -> Option<Plugin> {
        let said = self.said(app)?;
        if said.others().next().is_some() {
            return Some(Plugin::Other);
        }
        let hooks = self.codex_hooks().filter(|_| self.has_marketplace(&said));
        Some(match (said.ours(), hooks) {
            // Claude Code runs the plugin from the marketplace's folder.
            (Some(_), Some(_)) if app.id == "code" => Plugin::Installed,
            (Some(on), Some(hooks)) if self.codex_has(&hooks) => {
                if on && !said.approved(&hooks) {
                    Plugin::Unapproved
                } else {
                    Plugin::Installed
                }
            }
            _ => Plugin::Absent,
        })
    }

    /// Whether the app's settings hold CPersona+'s own plugin, turned on or not, or may:
    /// those of an app that takes a plugin do when they cannot be read.
    pub(super) fn may_have_our_plugin(&self, app: &App) -> bool {
        let ours = |said: Said| said.ours().is_some();
        app.plugins.is_some() && self.said(app).is_none_or(ours)
    }

    /// Whether the settings name this marketplace's folder. Codex writes a folder with
    /// every link on the way to it followed.
    fn has_marketplace(&self, said: &Said) -> bool {
        let this = self.marketplace.to_str();
        let named = said.marketplace.as_deref().zip(this);
        named.is_some_and(|(named, this)| same_file(named, this))
    }

    fn said(&self, app: &App) -> Option<Said> {
        let file = app.plugins.as_ref()?;
        let text = text(file).ok()?.unwrap_or_default();
        // Claude Code reads a file that begins with a byte order mark.
        let text = text.trim_start_matches('\u{feff}');
        let settings = match file.extension().and_then(OsStr::to_str) {
            Some("toml") => toml::from_str(text).ok()?,
            _ if text.trim().is_empty() => Json::Null,
            _ => serde_json::from_str(text).ok()?,
        };
        Some(Said::of(app.id, settings))
    }

    /// Codex runs a copy of its own, so one of other files than the marketplace has now can
    /// be there.
    fn codex_has(&self, hooks: &str) -> bool {
        let copies = self.places.codex_dir().join("plugins/cache");
        let versions = fs::read_dir(copies.join(MARKETPLACE).join(PLUGIN));
        let mut versions = versions.into_iter().flatten().flatten();
        versions.any(|version| version.path().join("hooks").join(hooks).is_file())
    }

    /// Where the agent_id of a plugin that was removed is kept for the next one, beside the
    /// marketplace.
    fn agent_id_note(&self, app: &App) -> PathBuf {
        let name = format!("{}-agent-id", app.id);
        self.marketplace.with_file_name(name)
    }

    /// Makes the note say what the plugin that is there has: its agent_id, or none. With no
    /// plugin there, the note stays. To be done before anything that removes a plugin.
    fn note_agent_id(&self, app: &App, said: &Said) -> Result<(), Reason> {
        if said.ours().is_none() && said.others().next().is_none() {
            return Ok(());
        }
        let note = self.agent_id_note(app);
        match fs::remove_file(&note) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(Reason::NoCopy),
            _ => {}
        }
        let Some(id) = said.agent_id() else {
            return Ok(());
        };
        write_new(&note, id.as_bytes(), 0o600).map_err(|_| Reason::NoCopy)
    }

    fn noted_agent_id(&self, app: &App) -> Result<Option<String>, Reason> {
        text(&self.agent_id_note(app)).map_err(|()| Reason::Failed)
    }

    fn takes_plugin(&self, id: &str) -> Result<bool, Reason> {
        Ok(named(&apps(self.places), id)?.plugins.is_some())
    }

    /// Adds CPersona+'s entry and then, to an app that takes one, the plugin. What is there
    /// already stays as it is, but for an entry that is not for the CPersona `to`, where that
    /// is given. `shown` is the plugin the screen showed there.
    pub fn connect(
        &self,
        id: &str,
        shown: Option<Plugin>,
        to: Option<&Target>,
    ) -> Result<Row, Failure> {
        let command = self.command(id);
        let row = match to {
            Some(to) => self.connect_entry_to(id, &command, to)?,
            None => self.connect_entry(id, &command)?,
        };
        if !self.takes_plugin(id)?
            || matches!(row.plugin, Some(Plugin::Installed | Plugin::Unapproved))
        {
            return Ok(row);
        }
        if !self.set_up {
            return Err(Reason::NotSetUp.into());
        }
        let command = command?.ok_or(Reason::NoCommand)?;
        let _turn = marketplace_turn();
        self.add_plugin(id, &command, shown)
            .map_err(|_| Reason::Plugin)?;
        let row = self.settled(id, |_| true)?;
        match row.plugin {
            Some(Plugin::Installed | Plugin::Unapproved) => Ok(row),
            _ => Err(Reason::Plugin.into()),
        }
    }

    /// Removes the plugin and then the entry, both only where they are CPersona+'s.
    pub fn disconnect(&self, id: &str) -> Result<Row, Failure> {
        let command = self.command(id);
        let placed = named(&apps(self.places), id)?.unplaced.is_none();
        // The other apps do not wait: a command about a plugin can take minutes.
        if placed && self.takes_plugin(id)? {
            let _turn = marketplace_turn();
            self.remove_plugin(id, &command)?;
        }
        self.disconnect_entry(id, &command)
    }

    fn add_plugin(&self, id: &str, command: &Command, shown: Option<Plugin>) -> Result<(), Reason> {
        let all = apps(self.places);
        let app = named(&all, id)?;
        let said = self.said(app).ok_or(Reason::Unreadable)?;
        self.note_agent_id(app, &said)?;
        let agent_id = self.noted_agent_id(app)?;
        self.write_marketplace()?;

        if !self.has_marketplace(&said) {
            let mut calls = Vec::new();
            // One of the same name in another folder: Codex adds none beside it.
            if said.marketplace.is_some() {
                calls.push(words(&["plugin", "marketplace", "remove", MARKETPLACE]));
            }
            let mut add = words(&["plugin", "marketplace", "add"]);
            add.push(self.marketplace.into());
            calls.push(add);
            self.run_for_plugin(app, command, &calls)?;
        }
        // The other plugin goes only once this one can be installed.
        let said = self.said(app).ok_or(Reason::Unreadable)?;
        if !self.has_marketplace(&said) {
            return Err(Reason::Failed);
        }
        let others: Vec<_> = said.others().map(|from| uninstalling(id, from)).collect();
        if !others.is_empty() {
            if shown != Some(Plugin::Other) {
                return Err(Reason::Changed);
            }
            self.run_for_plugin(app, command, &others)?;
            let said = self.said(app).ok_or(Reason::Unreadable)?;
            if said.others().next().is_some() {
                return Err(Reason::Failed);
            }
        }
        let ours = plugin_id(MARKETPLACE);
        let mut install = match id {
            "code" => words(&["plugin", "install", &ours, "--scope", "user"]),
            _ => words(&["plugin", "add", &ours]),
        };
        if let Some(agent_id) = &agent_id {
            install.extend(words(&["--config", &format!("agent_id={agent_id}")]));
        }
        self.run_for_plugin(app, command, &[install])?;
        let said = self.said(app);
        if said.is_some_and(|said| said.agent_id() == agent_id.as_deref()) {
            let _ = fs::remove_file(self.agent_id_note(app));
        }
        Ok(())
    }

    fn remove_plugin(
        &self,
        id: &str,
        command: &Result<Option<Command>, Reason>,
    ) -> Result<(), Reason> {
        let all = apps(self.places);
        let app = named(&all, id)?;
        let Some(file) = &app.plugins else {
            return Ok(());
        };
        let Some(said) = self.said(app) else {
            // No app has a plugin of CPersona+'s while the folder it comes from is not
            // there, so what the settings would say does not matter.
            return match self.marketplace.exists() {
                false => Ok(()),
                true if *file == app.file => Err(Reason::Unreadable),
                true => Err(Reason::PluginSettings),
            };
        };
        let mut calls = Vec::new();
        if said.ours().is_some() {
            self.note_agent_id(app, &said)?;
            calls.push(uninstalling(id, MARKETPLACE));
        }
        if said.marketplace.is_some() {
            calls.push(words(&["plugin", "marketplace", "remove", MARKETPLACE]));
        }
        if !calls.is_empty() {
            let command = command.as_ref().map_err(|reason| *reason)?;
            let command = command.as_ref().ok_or(Reason::NoCommand)?;
            self.run_for_plugin(app, command, &calls)
                .map_err(|_| Reason::Plugin)?;
        }
        // The marketplace's files go with the last AI app that has it.
        let has_it = |app: &App| match self.said(app) {
            Some(said) => said.ours().is_some() || said.marketplace.is_some(),
            None => app.plugins.is_some(),
        };
        if has_it(app) {
            return Err(Reason::Plugin);
        }
        if !all.iter().any(has_it) {
            // Whole or not at all, as it is written: a part of it that stayed would be taken
            // for all of it the next time.
            let old = self.beside(".old");
            let _ = fs::remove_dir_all(&old);
            let _ = rename_when(self.marketplace, &old, || Ok(()));
            let _ = fs::remove_dir_all(&old);
        }
        Ok(())
    }

    /// The marketplace's folder under another name, with `ending` after its own.
    fn beside(&self, ending: &str) -> PathBuf {
        let mut name = self.marketplace.as_os_str().to_os_string();
        name.push(ending);
        name.into()
    }

    fn run_for_plugin(
        &self,
        app: &App,
        command: &Command,
        calls: &[Vec<OsString>],
    ) -> Result<(), Reason> {
        let file = app.plugins.as_deref().ok_or(Reason::Failed)?;
        // Claude Code keeps its plugins in another file than its servers.
        let label = match file == app.file {
            true => app.id.to_owned(),
            false => format!("{}-plugins", app.id),
        };
        self.run_on(file, &label, command, calls)
    }

    /// The name of Codex's hooks file in the marketplace, if the hooks start this launcher.
    fn codex_hooks(&self) -> Option<String> {
        let plugin = self.marketplace.join(PLUGIN);
        let read = |file: &str| -> Option<Json> {
            serde_json::from_slice(&fs::read(plugin.join(file)).ok()?).ok()
        };
        let hooks = read("hooks/hooks.json")?;
        let starts = hooks.pointer("/hooks/SessionStart/0/hooks/0/command")?;
        if Path::new(starts.as_str()?) != self.launcher()? {
            return None;
        }
        let manifest = read(".codex-plugin/plugin.json")?;
        let hooks = manifest["hooks"].as_str()?.strip_prefix("./hooks/")?;
        Some(hooks.to_owned())
    }

    /// Writes the marketplace's files, unless they are there and start this launcher.
    fn write_marketplace(&self) -> Result<(), Reason> {
        if self.codex_hooks().is_some() {
            return Ok(());
        }
        let (package, version) = self.package.ok_or(Reason::NotSetUp)?;
        let launcher = self.launcher().ok_or(Reason::NotSetUp)?;
        let files = marketplace_files(package, version, launcher).map_err(|_| Reason::Failed)?;
        // Whole, or not there: a folder of this name was written to its end.
        let (new, old) = (self.beside(".new"), self.beside(".old"));
        let _ = fs::remove_dir_all(&new);
        let _ = fs::remove_dir_all(&old);
        let written = files.iter().try_for_each(|(name, bytes)| {
            let file = new.join(name);
            fs::create_dir_all(file.parent().unwrap_or(&new))?;
            fs::write(file, bytes)
        });
        written.map_err(|_| Reason::Failed)?;
        // The one that is there goes last: Claude Code runs its plugin from it, and Windows
        // removes no file that is open.
        let there = self.marketplace.exists();
        if there {
            rename_when(self.marketplace, &old, || Ok(()))?;
        }
        let done = rename_when(&new, self.marketplace, || Ok(()));
        if done.is_err() && there {
            let _ = rename_when(&old, self.marketplace, || Ok(()));
        }
        let _ = fs::remove_dir_all(&old);
        done
    }
}

fn uninstalling(id: &str, from: &str) -> Vec<OsString> {
    let plugin = plugin_id(from);
    match id {
        "code" => words(&["plugin", "uninstall", &plugin, "--scope", "user"]),
        _ => words(&["plugin", "remove", &plugin]),
    }
}

/// Every file of the marketplace, by its path in it. `package` is CPersona's, which carries
/// the skills and what `cpersona hook` runs; one without either has no plugin to give.
fn marketplace_files(
    package: &Path,
    version: &str,
    launcher: &Path,
) -> io::Result<Vec<(String, Vec<u8>)>> {
    fs::metadata(package.join("agent_hooks.py"))?;
    let launcher = launcher.to_str().ok_or(io::ErrorKind::InvalidData)?;
    let mut files = Vec::new();
    skills_in(
        &package.join("skills"),
        &format!("{PLUGIN}/skills"),
        &mut files,
    )?;
    if files.is_empty() {
        return Err(io::ErrorKind::NotFound.into());
    }
    files.sort();
    let json = |value: Json| format!("{value:#}\n").into_bytes();
    let about = "Hooks and agent skills that make an agent use CPersona's memory at the right \
                 moments: look before the first action and before each answer, store as it goes, \
                 and restore the task after the conversation is compacted. Installed by the \
                 CPersona+ app, which connects the CPersona MCP server too.";
    let maker = serde_json::json!({"name": "Cloto-dev", "url": "https://github.com/Cloto-dev"});
    let manifest = serde_json::json!({
        "name": PLUGIN,
        "version": version,
        "description": about,
        "author": maker,
        "homepage": "https://cloto-dev.github.io/CPersona/",
        "repository": "https://github.com/Cloto-dev/cpersona",
        "license": "MIT",
    });
    let mut for_claude_code = manifest.clone();
    for_claude_code["userConfig"] = serde_json::json!({"agent_id": {
        "type": "string",
        "title": "Agent ID",
        "description": "The agent_id this agent stores and recalls its memory under. Use the \
                        same one wherever the agent should share that memory. Left empty, the \
                        agent uses \"default\", or the agent_id your CLAUDE.md already names.",
    }});
    // With `args`, Claude Code starts the program itself, with no shell in between.
    let started = |event: &str| serde_json::json!({"command": launcher, "args": ["hook", event]});
    let in_a_shell = |event: &str| {
        let unix = String::from_utf8_lossy(&sh_quoted(Path::new(launcher))).into_owned();
        serde_json::json!({
            "command": format!("{unix} hook {event}"),
            "commandWindows": format!("{} hook {event}", quoted_on_windows(launcher)),
        })
    };
    files.extend([
        (
            ".claude-plugin/marketplace.json".to_owned(),
            json(serde_json::json!({
                "name": MARKETPLACE,
                "description": "The CPersona plugin of the CPersona+ app on this computer.",
                "owner": maker,
                "plugins": [
                    {"name": PLUGIN, "source": format!("./{PLUGIN}"), "description": about},
                ],
            })),
        ),
        (
            format!("{PLUGIN}/.claude-plugin/plugin.json"),
            json(for_claude_code),
        ),
        (
            format!("{PLUGIN}/hooks/hooks.json"),
            json(hooks_running(started)),
        ),
    ]);
    let for_codex = json(hooks_running(in_a_shell));
    let mut all = Sha256::new();
    let parts = files.iter().map(|(name, bytes)| (name.as_str(), bytes));
    for (name, bytes) in parts.chain([("codex", &for_codex)]) {
        for part in [name.as_bytes(), bytes] {
            all.update((part.len() as u64).to_be_bytes());
            all.update(part);
        }
    }
    let mark: String = all
        .finalize()
        .iter()
        .take(8)
        .map(|b| format!("{b:02x}"))
        .collect();
    let mut manifest = manifest;
    manifest["skills"] = "./skills/".into();
    manifest["hooks"] = format!("./hooks/codex-{mark}.json").into();
    files.push((
        format!("{PLUGIN}/.codex-plugin/plugin.json"),
        json(manifest),
    ));
    files.push((format!("{PLUGIN}/hooks/codex-{mark}.json"), for_codex));
    Ok(files)
}

/// The moments CPersona has a reminder for, as in its public plugin.
fn hooks_running(run: impl Fn(&str) -> Json) -> Json {
    let hook = |event: &str| {
        let mut hook = run(event);
        hook["type"] = "command".into();
        hook["timeout"] = HOOK_LIMIT.into();
        serde_json::json!([hook])
    };
    serde_json::json!({"hooks": {
        "SessionStart": [
            {"matcher": "startup|clear", "hooks": hook("session-start")},
            {"matcher": "compact", "hooks": hook("compact")},
        ],
        "UserPromptSubmit": [{"hooks": hook("prompt")}],
    }})
}

/// A program's path in a command line that both cmd and PowerShell may be given. A path
/// with a character either reads something into is written for PowerShell, which Codex uses
/// where there is one. That takes the curly single quotes for the plain one, and a user's
/// name can have one.
pub(super) fn quoted_on_windows(path: &str) -> String {
    let plain = |c: char| c.is_alphanumeric() || matches!(c, '\\' | '/' | ':' | '.' | '-' | '_');
    match path.chars().all(plain) {
        true => path.to_owned(),
        false => {
            let quote = |c: char| matches!(c, '\'' | '\u{2018}'..='\u{201b}');
            let whole = path.chars();
            let whole = whole.flat_map(|c| quote(c).then_some(c).into_iter().chain([c]));
            format!("& '{}'", whole.collect::<String>())
        }
    }
}

fn skills_in(dir: &Path, name: &str, files: &mut Vec<(String, Vec<u8>)>) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let own = entry.file_name();
        let name = format!("{name}/{}", own.to_str().ok_or(io::ErrorKind::InvalidData)?);
        match entry.path().is_dir() {
            true => skills_in(&entry.path(), &name, files)?,
            false => files.push((name, fs::read(entry.path())?)),
        }
    }
    Ok(())
}
