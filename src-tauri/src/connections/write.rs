//! Adding CPersona+'s one MCP entry to an AI app's settings, and removing it. For the apps
//! that take one, [`plugin`] adds and removes CPersona's plugin with it, [`switch`] has an
//! entry of another install start CPersona+'s CPersona, and [`remote`] has the entry reach a
//! server on another computer.
//!
//! The settings belong to another program, which may write them at any time, and are
//! changed through that program's own command where it has one. So a change can fail
//! at any point, and what the command said, or that a file was replaced, does not
//! tell what the settings hold. One rule covers it:
//!
//! - Before a change, the settings are read, and [`Connector::blocked`] says whether
//!   the entry may be added. The screen shows that same answer.
//! - Nothing is changed before a copy of the file is kept in the app's data folder.
//! - After a change, whatever came of it, the settings are read again, and they alone
//!   decide whether it worked. Nothing is tried again: the row then shows what the
//!   settings hold, and the user decides. Only an entry that the program's command took
//!   out, and did not add the one in its place, is put back ([`replaced`]).
//!
//! An entry is ours when its command is CPersona+'s launcher, or the path of a link to it,
//! whatever its name, and only such an entry is ever removed. One that the AI app cannot
//! start as it is does not count as connected, and connecting puts it right. A file that
//! cannot be read as settings is never written.

pub mod plugin;
pub mod remote;
mod replaced;
pub mod switch;

use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::ser::SerializeMap;
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use tauri::Manager;

use super::*;
use crate::general::{self, Chosen};
use crate::processes::{self, Noted, has_path, same_file};
use crate::provision::first_run::settings;
use crate::provision::terminal::{
    Opened, SHELL_LIMIT, SYSTEM_PATH, login_shell, opened_now, own_path, user_env,
};
use crate::provision::{self, Call, Env, Host, System, Wanted, newer};
use crate::remotes::{self, Target};
use crate::service::{Record, Settings};
use crate::tray;
use remote::Uses;
use switch::Undo;

/// The name of the entry CPersona+ adds.
const NAME: &str = "cpersona";
/// How many copies of one app's settings are kept, besides one that an entry can come back
/// from ([`Connector::replaced`]). They can hold other servers' tokens, so they do not pile up.
const COPIES: usize = 10;
/// How long an app's command may take. It only edits a file.
const COMMAND_LIMIT: Duration = Duration::from_secs(60);

/// Why connecting is not offered, or why a change did not happen.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Reason {
    /// The app was not found on this computer.
    Missing,
    /// Which settings file the app reads here is not known, so nothing is written.
    Unsupported,
    /// The app has no settings yet, and makes the folder for them when it is first opened.
    NotOpened,
    /// A settings file is there but cannot be read as one.
    Unreadable,
    /// The app already starts a CPersona that is not CPersona+'s.
    OtherInstall,
    /// CPersona+ has not finished setting CPersona up.
    NotSetUp,
    /// The same store is opened with other settings than the entry gives or would give, by
    /// another AI app's entry or by the service that runs for it. CPersona refuses the clients
    /// of a store whose settings differ, so one of the two would be left without its memory.
    StoreSettings,
    /// As that, but only its last service had such settings: nothing read here uses the store
    /// now, and what had it started can use it again.
    StoreSettingsLast,
    /// Another change of this app's settings is under way.
    Busy,
    /// The app's own command was not found.
    NoCommand,
    /// The settings could not be copied first, so they were not changed.
    NoCopy,
    /// The settings file changed while it was being edited, so it was left as it is.
    Changed,
    /// The settings, read again, do not hold what they should.
    Failed,
    /// The plugin could not be installed, or removed. The entry is there: it is added
    /// before the plugin, and stays while the plugin does.
    Plugin,
    /// Claude Code's settings of its plugins, a file of their own, cannot be read, and the
    /// plugin can be in them. So nothing was removed, the entry included.
    PluginSettings,
    /// The entry of the other install is for a server reached over a network.
    Remote,
    /// The entry, or another one of its store, does not tell which store it opens, how
    /// CPersona is started, or all the settings it is given.
    NotTold,
    /// A CPersona newer than CPersona+'s opens the store the entry names or would name: the
    /// entry itself starts it, another AI app's entry names its version, or it is the store's
    /// service. It may have changed the store in a way the older one does not read.
    Newer,
    /// The version of the CPersona the entry starts could not be told.
    Unversioned,
    /// Only a folder's own settings start the other install.
    FolderOnly,
    /// The entry of the other install says that it is turned off.
    TurnedOff,
    /// No server is registered by the id to connect to.
    UnknownRemote,
    /// The CPersona that is set up is of a version that relays to no registered server.
    NoRelay,
    /// The entry of CPersona+'s that was there is gone: the app's command took it out and did
    /// not add the new one, and it could not be put back. The newest copy of the settings
    /// file has it.
    EntryLost,
}

/// Why a change did not happen, as the screens get it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Failure {
    pub reason: Reason,
}

impl From<Reason> for Failure {
    fn from(reason: Reason) -> Failure {
        Failure { reason }
    }
}

/// The CPersona on this computer that an AI app's settings start and that is not CPersona+'s.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Local {
    /// The settings name its version, one from before CPersona had a local service, so the
    /// screens cannot read its store.
    Old,
    /// Any other. When its version is not known, nothing is said of it.
    Other,
}

/// What tells that an AI app uses a CPersona on a server.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Remote {
    /// An entry in its settings.
    Set,
    /// Only that it once used a connector named so, which may be gone.
    Seen,
}

/// The first CPersona version with a local service, and all before its pre-releases.
const WITH_SERVICE: &str = "2.7.dev0";

/// Whether the CPersona an entry starts is known to have no local service.
pub(super) fn starts_no_service(e: &Entry) -> bool {
    switch::pinned_by(e).is_some_and(|v| newer(WITH_SERVICE, &v))
}

/// One AI app's row on the connections screen.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Row {
    #[serde(flatten)]
    pub app: AppStatus,
    /// The CPersona here that entries of another install start; None when none is turned on.
    pub local: Option<Local>,
    /// The CPersona on a server the app reaches, or may.
    pub remote: Option<Remote>,
    /// Why CPersona+'s entry may not be added; None when it may, and when it is there. One
    /// that is there and that the app cannot start is put right by connecting.
    /// Only `unsupported` can stand beside an entry of ours, which then cannot be
    /// removed here either, as another file than the one shown may be the one in use.
    pub blocked: Option<Reason>,
    /// Where an entry of another install keeps CPersona+'s from being added, or is there
    /// beside it: why that one may not be switched to CPersona+'s CPersona; None when it may.
    pub switch_blocked: Option<Reason>,
    /// Whether the entry of ours is one that was switched, and can be put back.
    pub undo: Option<Undo>,
    /// The other AI app, by its id, in whose settings CPersona+'s entry is and whose
    /// servers this app starts too: without an entry of its own it still can use CPersona.
    pub through: Option<&'static str>,
    /// CPersona's plugin there; None for an app that takes none, and when its settings do
    /// not tell.
    pub plugin: Option<plugin::Plugin>,
    /// Whether connecting the app to this computer would give it a new, empty store though the
    /// user has one: that one was last used with settings an entry does not carry, so it is
    /// not the store an entry names ([`store_to_name`]). False where that adds no entry, as
    /// where the entry of before comes back with an app that uses a server ([`replaced`]).
    pub new_store: bool,
    /// The CPersona the app uses; None when its settings tell of none.
    pub uses: Option<Uses>,
    /// Why the app may not be connected to the store on this computer. As `blocked`, but told
    /// also where CPersona+'s entry is there and is for a server.
    pub local_blocked: Option<Reason>,
    /// Why the app may not be connected to a registered server, whichever it is.
    pub remote_blocked: Option<Reason>,
    /// Whether an entry for a server would leave out something that the entry there now holds:
    /// settings of CPersona's, or what the AI app has for a server, as that it is turned off.
    /// It is in the copy of the file, and comes back with the app to this computer.
    pub drops_settings: bool,
}

/// What a change needs of this computer. Everything is passed in, so tests point it
/// at a temporary folder and a stand-in for the apps' commands.
pub struct Connector<'a> {
    pub sys: &'a dyn System,
    pub places: &'a Places,
    /// CPersona+'s launcher starts a setup that was finished.
    pub set_up: bool,
    /// The CPersona version the launcher starts, or will once it is set up.
    pub version: &'a str,
    /// The store the entry names.
    pub store: &'a str,
    /// The user chose that store in the setup. One that was there when it was chosen still is
    /// ([`general::chosen_store`]).
    pub chosen: bool,
    /// The services that run now.
    pub running: &'a [Record],
    /// The stores CPersona noted, the last used first.
    pub noted: &'a [Noted],
    /// Where copies of settings files are kept.
    pub copies: &'a Path,
    /// The folder of CPersona+'s own marketplace, whether or not it is there.
    pub marketplace: &'a Path,
    /// The ids of the registered servers.
    pub remotes: &'a [String],
    /// The package of the CPersona that is set up, and its version.
    pub package: Option<(&'a Path, &'a str)>,
    /// The user's login shell.
    pub shell: Option<&'a Path>,
    /// This app's environment.
    pub env: &'a Env,
}

/// An AI app's own command as found, and the environment it runs in.
struct Command {
    program: PathBuf,
    env: Vec<(OsString, OsString)>,
    /// A terminal opened now has the app keep its settings in another folder than the one
    /// read here ([`Connector::is_elsewhere`]).
    elsewhere: bool,
}

impl Connector<'_> {
    fn launcher(&self) -> Option<&Path> {
        self.places.launcher.as_deref()
    }

    /// Every AI app's row, in the screen's order.
    pub fn rows(&self) -> Vec<Row> {
        let all = apps(self.places);
        all.iter().map(|app| self.row(app, &all)).collect()
    }

    fn row(&self, app: &App, all: &[App]) -> Row {
        let mut lenders = self.lenders(app, all);
        let status = app.status(self.launcher());
        let blocked = self.blocked(app, all);
        let local_blocked = self.local_blocked(app, all);
        Row {
            app: status,
            local: self.local(app),
            remote: self.remote(app),
            blocked,
            switch_blocked: self.switching(app, all).and_then(Result::err),
            undo: self.undoable(app),
            through: lenders
                .find(|lender| lender.holds_ours(self.launcher()))
                .map(|lender| lender.id),
            plugin: self.plugin(app),
            new_store: local_blocked.is_none() && self.gets_a_new_store(app, all),
            uses: self.uses(app),
            local_blocked,
            remote_blocked: self.remote_blocked(app, all),
            drops_settings: self.drops_settings(app),
        }
    }

    fn local(&self, app: &App) -> Option<Local> {
        let here = app.others(self.launcher());
        let here = here.filter(|e| e.command.is_some() && !starts_relay(e));
        // One that may have a service is told before one that has none.
        here.map(|e| {
            if starts_no_service(e) {
                Local::Old
            } else {
                Local::Other
            }
        })
        .reduce(|a, b| if a == b { a } else { Local::Other })
    }

    fn remote(&self, app: &App) -> Option<Remote> {
        let mut others = app.others(self.launcher());
        if others.any(|e| e.server().is_some() || e.remote().is_some()) {
            Some(Remote::Set)
        } else {
            app.connector_seen.then_some(Remote::Seen)
        }
    }

    /// Whether connecting the app to this computer adds an entry whose store is not there yet,
    /// though the user has one: one that CPersona noted with settings an entry does not carry,
    /// or the one of an entry that does not come back. One who chose the store knows that it is
    /// another.
    fn gets_a_new_store(&self, app: &App, all: &[App]) -> bool {
        if self.chosen || is_there(self.store) {
            return false;
        }
        let configured = |n: &Noted| n.settings.as_ref().is_some_and(|s| !s.is_empty());
        let mut noted = self.noted.iter();
        let passed_over = noted.any(|n| is_there(&n.path) && configured(n));
        match app.holds_ours(self.launcher()) {
            false => passed_over,
            true => self.gets_another(app, all) && (passed_over || self.replaced(app).is_some()),
        }
    }

    /// The apps whose servers `app` starts besides its own: Grok Build reads those of
    /// Claude Code's and Cursor's settings too, unless the user turned that off.
    fn lenders<'a>(&self, app: &App, all: &'a [App]) -> impl Iterator<Item = &'a App> {
        let lends: &[&str] = match app.id {
            "grok" => &["code", "cursor"],
            _ => &[],
        };
        all.iter().filter(|a| lends.contains(&a.id))
    }

    /// Why CPersona+'s entry may not be added to `app`'s settings, if it may not.
    fn blocked(&self, app: &App, all: &[App]) -> Option<Reason> {
        match self.untouchable(app, all) {
            None if app.holds_ours(self.launcher()) => None,
            None => self.store_blocked(all),
            reason => reason,
        }
    }

    /// Why `app`'s settings may hold no entry of CPersona+'s, whatever that is for. Nothing is
    /// in the way of one that is there, but that the file may not be the one in use.
    fn untouchable(&self, app: &App, all: &[App]) -> Option<Reason> {
        let status = app.status(self.launcher());
        let theirs = |lender: &App| lender.status(self.launcher()).other;
        if !status.present {
            Some(Reason::Missing)
        } else if app.unplaced.is_some() {
            app.unplaced
        } else if app.holds_ours(self.launcher()) {
            None
        } else if status.unreadable {
            Some(Reason::Unreadable)
        } else if status.other || self.lenders(app, all).any(theirs) {
            Some(Reason::OtherInstall)
        } else {
            None
        }
    }

    /// Why an entry may not name the store on this computer, if it may not.
    fn store_blocked(&self, all: &[App]) -> Option<Reason> {
        if self.newer_opens(all, self.store) {
            Some(Reason::Newer)
        } else if let Some(reason) = self.store_differs(all, self.store, &Settings::default()) {
            Some(reason)
        } else if !self.set_up {
            // Last: the setup offers every app that only the setup itself is in the way of.
            Some(Reason::NotSetUp)
        } else {
            None
        }
    }

    /// Whether a CPersona newer than CPersona+'s is known to open the store at `path`: an
    /// entry of the apps read here names its version, or it is the store's service that runs.
    fn newer_opens(&self, all: &[App], path: &str) -> bool {
        let mut named = entries_of(path, all).filter_map(switch::pinned_by);
        let mut serving = services_of(path, self.running).filter_map(Record::version);
        named.any(|v| newer(&v, self.version)) || serving.any(|v| newer(v, self.version))
    }

    /// Whether the store at `path` is opened with other settings than `mine`, or was last. The
    /// entries of the apps read here tell, and so does the store's service, which an app not
    /// read here, or a person, can have started: the one that runs, else the last that ran.
    fn store_differs(&self, all: &[App], path: &str, mine: &Settings) -> Option<Reason> {
        if differs_now(all, self.running, path, mine, &self.places.home) {
            return Some(Reason::StoreSettings);
        }
        let none_runs = services_of(path, self.running).next().is_none();
        let last = noted_settings(self.noted, path).filter(|_| none_runs);
        last.is_some_and(|last| last != mine)
            .then_some(Reason::StoreSettingsLast)
    }

    /// Adds CPersona+'s entry to the app's settings. Where one is there already, nothing is
    /// changed, but for one that the app cannot start as it is: that gets the arguments it
    /// has to have, and nothing else of it changes.
    fn connect_entry(
        &self,
        id: &str,
        command: &Result<Option<Command>, Reason>,
    ) -> Result<Row, Failure> {
        let all = apps(self.places);
        let app = named(&all, id)?;
        let row = self.row(app, &all);
        if let Some(reason) = row.blocked {
            return Err(reason.into());
        }
        if matches!(command, Ok(Some(command)) if command.elsewhere) {
            return Err(Reason::Unsupported.into());
        }
        if row.app.ours {
            return Ok(row);
        }
        let launcher = self.launcher().ok_or(Reason::NotSetUp)?;
        let mut mended = None;
        for e in app.own_entries().into_iter().flatten() {
            if classify(e, Some(launcher)) == Some(Kind::Ours) && app.cuts(e) {
                let command = Path::new(e.command.as_deref().unwrap_or_default());
                self.start_ours(app, e, command)?;
                mended = Some(self.starts_ours(id, e.clone(), command)?);
            }
        }
        if let Some(row) = mended {
            return Ok(row);
        }
        match command.as_ref().map_err(|reason| *reason)? {
            Some(command) => {
                let set = settings(self.store);
                let add = adding(app.id, NAME, &set, launcher, &[]);
                self.run(app, command, &[add])?;
            }
            None => self.add(app, launcher)?,
        }
        self.settled(id, |app| {
            let mut entries = app.own_entries().into_iter().flatten();
            entries.any(|e| {
                let mut carried = settings(self.store).into_iter();
                classify(e, Some(launcher)) == Some(Kind::Ours)
                    && carried.all(|(name, value)| e.var(name) == Some(&value))
            })
        })
    }

    /// Removes every entry that starts CPersona+'s launcher from the app's own
    /// settings file, the one place CPersona+ adds one to. Where none is there,
    /// nothing is changed.
    fn disconnect_entry(
        &self,
        id: &str,
        command: &Result<Option<Command>, Reason>,
    ) -> Result<Row, Failure> {
        let all = apps(self.places);
        let app = named(&all, id)?;
        if let Some(reason) = app.unplaced {
            return Err(reason.into());
        }
        let entries = app.own_entries().ok_or(Reason::Unreadable)?;
        let ours: Vec<&str> = entries
            .iter()
            .filter(|e| classify(e, self.launcher()) == Some(Kind::Ours))
            .map(|e| e.name.as_str())
            .collect();
        if !ours.is_empty() {
            match command.as_ref().map_err(|reason| *reason)? {
                Some(command) => {
                    // A name that starts with a dash would be read as a flag.
                    let names = ours.iter().filter(|name| !name.starts_with('-'));
                    let calls: Vec<_> = names.map(|name| removing(app.id, name)).collect();
                    self.run(app, command, &calls)?;
                }
                None => self.edit(app, |servers| {
                    servers.retain(|server| self.kind(server) != Some(Kind::Ours));
                    Ok(())
                })?,
            }
        }
        self.settled(id, |app| !app.holds_ours(self.launcher()))
    }

    /// The app's row from the settings as they are now, if they hold what they should.
    fn settled(&self, id: &str, holds: impl Fn(&App) -> bool) -> Result<Row, Failure> {
        let all = apps(self.places);
        let app = named(&all, id)?;
        if holds(app) {
            Ok(self.row(app, &all))
        } else {
            Err(Reason::Failed.into())
        }
    }

    /// Whose a server of a JSON settings file being edited is, when it is a CPersona.
    fn kind(&self, (name, value): &(String, Node)) -> Option<Kind> {
        let Node::Kept(value) = value else {
            return None;
        };
        let value: Json = serde_json::from_str(value.get()).ok()?;
        let server = Json::Object([(name.clone(), value)].into_iter().collect());
        let entries = entries_of_json(Some(&server));
        entries.iter().find_map(|e| classify(e, self.launcher()))
    }

    /// Adds the entry to a JSON settings file, unless a CPersona came into it since it
    /// was checked.
    fn add(&self, app: &App, launcher: &Path) -> Result<(), Reason> {
        self.edit(app, |servers| {
            if servers.iter().any(|server| self.kind(server).is_some()) {
                return Err(Reason::Changed);
            }
            let entry = entry(launcher, given(app.id), settings(self.store))?;
            servers.push((NAME.to_owned(), entry));
            Ok(())
        })
    }

    /// The app's own command, ready to run; None for an app that has none. It is looked
    /// for before the settings are checked: the user's shell can take seconds to start,
    /// and what was checked should be what is changed.
    fn command(&self, id: &str) -> Result<Option<Command>, Reason> {
        let all = apps(self.places);
        let Some(cli) = &named(&all, id)?.cli else {
            return Ok(None);
        };
        let terminal = self.terminal();
        let path = self.search_path(terminal.as_ref());
        let on_path = std::env::split_paths(&path).filter(|dir| !self.places.passes_over(dir));
        let on_path = on_path.map(|dir| dir.join(cli.name));
        let known = cli.known.iter().cloned();
        let commands = known.chain(on_path).chain(cli.last.iter().cloned());
        let mut programs = commands.filter_map(|command| self.places.program(&command));
        let program = programs.find(|p| id != "grok" || !self.places.is_another_grok(p));
        let program = program.ok_or(Reason::NoCommand)?;
        let mut env = self.env_for_programs(&path);
        env.extend(self.places.moved());
        Ok(Some(Command {
            program,
            env,
            elsewhere: self.is_elsewhere(id, || terminal),
        }))
    }

    /// Whether the `terminal` opened now has the app `id` keep its settings in another
    /// folder than the one read here: the user's shell file sets it, or it was set since, and
    /// this app was started without it. What is read here is then not what the user's own
    /// Claude Code reads, for one, and an entry added to it would only seem to connect that.
    fn is_elsewhere(&self, id: &str, terminal: impl FnOnce() -> Option<Opened>) -> bool {
        let places = self.places;
        let (name, here) = match id {
            // Its settings file is in that folder only when the folder is moved.
            "code" => ("CLAUDE_CONFIG_DIR", places.claude_home.clone()),
            "codex" => ("CODEX_HOME", Some(places.codex_dir())),
            "grok" => ("GROK_HOME", Some(places.grok_dir())),
            _ => return false,
        };
        let here = here.as_deref().and_then(Path::to_str);
        let terminal = terminal().unwrap_or_default();
        let there = terminal.var(name);
        there.is_some_and(|there| !here.is_some_and(|here| same_file(here, there)))
    }

    /// Runs the app's own command on its settings, once for each of `calls`. How it
    /// ends is not looked at: the caller reads the settings.
    fn run(&self, app: &App, command: &Command, calls: &[Vec<OsString>]) -> Result<(), Reason> {
        self.run_on(&app.file, app.id, command, calls)
    }

    /// Runs `calls`, which change the settings file `file`. Its copies are named `label`.
    fn run_on(
        &self,
        file: &Path,
        label: &str,
        command: &Command,
        calls: &[Vec<OsString>],
    ) -> Result<(), Reason> {
        for (done, args) in calls.iter().enumerate() {
            match self.keep_copy(file, label) {
                // What the calls before this one changed is for the settings to tell.
                Err(_) if done > 0 => break,
                copy => copy?,
            };
            self.start(command, args);
        }
        Ok(())
    }

    /// Runs the app's own command once.
    fn start(&self, command: &Command, args: &[OsString]) {
        let call = Call {
            program: command.program.clone(),
            args: args.to_vec(),
            env: command.env.clone(),
            limit: Some(COMMAND_LIMIT),
            whole: true,
        };
        let _ = self.sys.run(&call, &mut |_| {}, &mut || {});
    }

    /// The environment a program is given: the user, the language, the system's folders and
    /// `path`, and nothing else of this app's. A setting of an AI app's own would point its
    /// command at another settings file than the one read here.
    fn env_for_programs(&self, path: &OsStr) -> Vec<(OsString, OsString)> {
        user_env(self.places.on, self.env, &self.places.home, path)
    }

    /// What a terminal opened now has; None when that is not told.
    fn terminal(&self) -> Option<Opened> {
        let Places { on, home, .. } = self.places;
        opened_now(*on, self.sys, self.shell, home, self.env)
    }

    /// Where programs are looked for: the folders `terminal` has, one opened now, then the
    /// shared ones. An app started from the Finder has only the system's own, and an AI app's
    /// command can be a script that needs another program (Node.js, for one). Where it is not
    /// told what a terminal has, this app's own come nearest, but on macOS.
    fn search_path(&self, terminal: Option<&Opened>) -> OsString {
        let on = self.places.on;
        let own = || {
            let path = own_path(self.env).filter(|_| on != Platform::Mac);
            std::env::split_paths(path.unwrap_or_default()).collect()
        };
        let told = terminal.map(|terminal| terminal.dirs.clone());
        let systems = (on != Platform::Windows).then_some(SYSTEM_PATH);
        let dirs = told.unwrap_or_else(own).into_iter();
        let dirs = dirs
            .chain(self.places.bin_dirs.iter().cloned())
            .chain(std::env::split_paths(systems.unwrap_or_default()))
            // Any other is a place relative to the folder this app runs in, or has a
            // character that no `PATH` can hold.
            .filter(|dir| dir.is_absolute() && std::env::join_paths([dir]).is_ok());
        std::env::join_paths(dirs).unwrap_or_default()
    }

    /// The copies kept under `label`, each with its number, the oldest first.
    fn copies_of(&self, label: &str) -> io::Result<Vec<(u64, PathBuf)>> {
        let number = |path: &Path| -> Option<u64> {
            let name = path.file_stem()?.to_str()?;
            name.strip_prefix(label)?.strip_prefix('-')?.parse().ok()
        };
        let there = fs::read_dir(self.copies)?.flatten().map(|e| e.path());
        let mut kept: Vec<_> = there.filter_map(|p| Some((number(&p)?, p))).collect();
        kept.sort();
        Ok(kept)
    }

    /// Keeps a copy of a settings file, for a person to look into, and for the
    /// user to put back after a switch. Returns what was copied; None when there is no
    /// file.
    fn keep_copy(&self, file: &Path, label: &str) -> Result<Option<Vec<u8>>, Reason> {
        let bytes = match fs::read(file) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(Reason::Unreadable),
        };
        private_folder(self.copies).map_err(|_| Reason::NoCopy)?;
        let kept = self.copies_of(label).map_err(|_| Reason::NoCopy)?;
        // The number is the time, for a person to find a copy by, but always past the
        // last one's: the clock can be set back, and two copies can come in one tick.
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_millis() as u64);
        let next = kept.last().map_or(now, |(last, _)| now.max(last + 1));
        let kind = file.extension().and_then(OsStr::to_str).unwrap_or("");
        let copy = self.copies.join(format!("{label}-{next:013}.{kind}"));
        write_new(&copy, &bytes, 0o600).map_err(|_| Reason::NoCopy)?;
        let mut old = kept.iter().rev().skip(COPIES - 1).peekable();
        if old.peek().is_some() {
            let entries = std::str::from_utf8(&bytes).ok();
            let entries = entries.and_then(|text| switch::entries_in(file, text));
            let comes_back = self.replaced_in(file, label, &entries.unwrap_or_default());
            let comes_back = comes_back.map(|before| before.number);
            for (_, old) in old.filter(|(number, _)| Some(*number) != comes_back) {
                let _ = fs::remove_file(old);
            }
        }
        Ok(Some(bytes))
    }

    /// Changes the app's `mcpServers` in its JSON settings file, and nothing else in it.
    fn edit(
        &self,
        app: &App,
        change: impl FnOnce(&mut Vec<(String, Node)>) -> Result<(), Reason>,
    ) -> Result<(), Reason> {
        self.rewrite(app, |text| edited(text, change))
    }

    /// Replaces the app's settings file with what `change` makes of its text, once a copy
    /// of it is kept.
    fn rewrite(
        &self,
        app: &App,
        change: impl FnOnce(&str) -> Result<String, Reason>,
    ) -> Result<(), Reason> {
        let before = self.keep_copy(&app.file, app.id)?;
        let was_there = matches!(app.reads.first(), Some(Read::Entries(_) | Read::Unreadable));
        if before.is_none() && was_there {
            // Claude Desktop moves its file away when it starts, and a new one in the old
            // place would have it take the wrong folder for its own.
            return Err(Reason::Changed);
        }
        let text = std::str::from_utf8(before.as_deref().unwrap_or_default())
            .map_err(|_| Reason::Unreadable)?;
        let after = change(text)?;
        replace(&app.file, before.as_deref(), after.as_bytes())
    }
}

fn named<'a>(all: &'a [App], id: &str) -> Result<&'a App, Reason> {
    all.iter().find(|a| a.id == id).ok_or(Reason::Missing)
}

/// What an app's entry gives the launcher. Cursor cuts a command that has no arguments at
/// each space, and the launcher's path has one on every Mac, and where the user's name has.
/// So its entry gives one that says what CPersona does without it. From 2.7.0b2 on `stdio` is
/// a command that does just that, and an earlier version, which does not know the word, runs
/// over stdio then, as with none.
pub(super) fn given(id: &str) -> &'static [&'static str] {
    match id {
        "cursor" => &["stdio"],
        _ => &[],
    }
}

/// The arguments with which each app's command adds an entry `name` that carries `settings`
/// and gives the launcher `args`. They differ in where the settings go: Claude Code's `-e`
/// takes every word up to the next flag, so the name goes before it. Claude Code writes to the
/// folder it runs in unless told `user`.
fn adding(
    id: &str,
    name: &str,
    settings: &[(&str, String)],
    launcher: &Path,
    args: &[&str],
) -> Vec<OsString> {
    let (before, flag, after): (&[&str], &str, &[&str]) = match id {
        "code" => (&["--scope", "user", name], "-e", &["--"]),
        "codex" => (&[name], "--env", &["--"]),
        _ => (&["--scope", "user"], "--env", &[name, "--"]),
    };
    let set = settings.iter();
    let set = set.flat_map(|(name, value)| [flag.into(), format!("{name}={value}").into()]);
    ["mcp", "add"]
        .iter()
        .chain(before)
        .map(OsString::from)
        .chain(set)
        .chain(after.iter().map(OsString::from))
        .chain([launcher.into()])
        .chain(args.iter().map(OsString::from))
        .collect()
}

/// The arguments with which each app's command removes an entry, from the user's own
/// settings only where it can edit others too.
fn removing(id: &str, name: &str) -> Vec<OsString> {
    let scope: &[&str] = match id {
        "code" | "grok" => &["--scope", "user"],
        _ => &[],
    };
    ["mcp", "remove"]
        .iter()
        .chain(scope)
        .chain([&name])
        .map(OsString::from)
        .collect()
}

/// The members of a JSON object, in the file's order.
#[derive(Default)]
struct Members(Vec<(String, Node)>);

/// A value of a JSON settings file: the text it is in the file, whatever it holds, or
/// an object being edited.
#[derive(Serialize)]
#[serde(untagged)]
enum Node {
    Kept(Box<RawValue>),
    Object(Members),
}

impl<'de> Deserialize<'de> for Members {
    fn deserialize<D: serde::Deserializer<'de>>(from: D) -> Result<Members, D::Error> {
        struct Visitor;
        impl<'de> serde::de::Visitor<'de> for Visitor {
            type Value = Members;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("an object")
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(
                self,
                mut map: A,
            ) -> Result<Members, A::Error> {
                let mut members = Vec::new();
                while let Some((name, value)) = map.next_entry()? {
                    members.push((name, Node::Kept(value)));
                }
                Ok(Members(members))
            }
        }
        from.deserialize_map(Visitor)
    }
}

impl Serialize for Members {
    fn serialize<S: serde::Serializer>(&self, to: S) -> Result<S::Ok, S::Error> {
        let mut map = to.serialize_map(Some(self.0.len()))?;
        for (name, value) in &self.0 {
            map.serialize_entry(name, value)?;
        }
        map.end()
    }
}

/// `text`, a JSON settings file, with `change` made to its `mcpServers`. Every other
/// value stays the text it was, in its place. An empty file is an empty object.
fn edited(
    text: &str,
    change: impl FnOnce(&mut Vec<(String, Node)>) -> Result<(), Reason>,
) -> Result<String, Reason> {
    let object = |text: &str| -> Result<Members, Reason> {
        match text.trim() {
            "" => Ok(Members::default()),
            text => serde_json::from_str(text).map_err(|_| Reason::Unreadable),
        }
    };
    let Members(mut root) = object(text)?;
    // Of a name given twice, JSON readers take the last.
    let at = root.iter().rposition(|(name, _)| name == "mcpServers");
    let mut servers = match at.map(|i| &root[i].1) {
        Some(Node::Kept(value)) => object(value.get())?,
        _ => Members::default(),
    };
    change(&mut servers.0)?;
    let servers = Node::Object(servers);
    match at {
        Some(i) => root[i].1 = servers,
        None => root.push(("mcpServers".to_owned(), servers)),
    }

    // The file's own indent, from its second line.
    let second = text.split_once('\n').map_or("", |(_, rest)| rest);
    let indent = &second[..second.len() - second.trim_start_matches([' ', '\t']).len()];
    let indent = if indent.is_empty() { "  " } else { indent };
    let mut out = Vec::new();
    let format = serde_json::ser::PrettyFormatter::with_indent(indent.as_bytes());
    Members(root)
        .serialize(&mut serde_json::Serializer::with_formatter(
            &mut out, format,
        ))
        .map_err(|_| Reason::Failed)?;
    if text.ends_with('\n') {
        out.push(b'\n');
    }
    let out = String::from_utf8(out).map_err(|_| Reason::Failed)?;
    // The formatter ends its lines in one way, and the values keep theirs. No text in JSON
    // has the end of a line in it.
    Ok(match text.contains("\r\n") {
        true => out.replace("\r\n", "\n").replace('\n', "\r\n"),
        false => out,
    })
}

/// CPersona+'s entry in a JSON settings file, which gives the launcher `args` and carries
/// `settings`.
fn entry(launcher: &Path, args: &[&str], settings: Vec<(&str, String)>) -> Result<Node, Reason> {
    let raw = |value: Json| {
        serde_json::value::to_raw_value(&value)
            .map(Node::Kept)
            .map_err(|_| Reason::Failed)
    };
    let launcher = launcher.to_str().ok_or(Reason::Failed)?;
    let env = settings.into_iter();
    let env = env.map(|(name, value)| Ok((name.to_owned(), raw(value.into())?)));
    let env = env.collect::<Result<_, Reason>>()?;
    Ok(Node::Object(Members(vec![
        ("type".to_owned(), raw("stdio".into())?),
        ("command".to_owned(), raw(launcher.into())?),
        ("args".to_owned(), raw(args.into())?),
        ("env".to_owned(), Node::Object(Members(env))),
    ])))
}

/// Replaces a settings file whole, through a new file beside it, which has its permissions
/// before it has its text. When the file no longer holds `before` (None: is no longer
/// absent), it is left as it is.
fn replace(file: &Path, before: Option<&[u8]>, after: &[u8]) -> Result<(), Reason> {
    // A link is followed, so the file it names is replaced and the link stays.
    let file = fs::canonicalize(file).unwrap_or_else(|_| file.to_path_buf());
    if before.is_none() {
        let folder = file.parent().ok_or(Reason::Failed)?;
        make_folder(folder).map_err(|_| Reason::Failed)?;
    }
    let mut new = file.as_os_str().to_os_string();
    new.push(".cpersona-plus.tmp");
    let new = PathBuf::from(new);
    // One left by a change that was cut off.
    let _ = fs::remove_file(&new);
    let done = new_file(&new, 0o600)
        .and_then(|made| {
            if before.is_some() {
                same_permissions(&file, &made)?;
            }
            fill(made, after)
        })
        .map_err(|e| match e.kind() {
            // The file is gone, or its folder.
            io::ErrorKind::NotFound => Reason::Changed,
            _ => Reason::Failed,
        })
        .and_then(|()| {
            rename_when(&new, &file, || {
                let now = match fs::read(&file) {
                    Ok(bytes) => Some(bytes),
                    Err(e) if e.kind() == io::ErrorKind::NotFound => None,
                    Err(_) => return Err(Reason::Unreadable),
                };
                match now.as_deref() == before {
                    true => Ok(()),
                    false => Err(Reason::Changed),
                }
            })
        });
    if done.is_err() {
        let _ = fs::remove_file(&new);
    }
    done
}

/// Renames `from` to `to` if `may` still says so just before. Windows refuses it while
/// another program has the file, or one in the folder, open, as a virus scanner does for a
/// moment with what was just written. So it is tried there for about a second.
pub(crate) fn rename_when(
    from: &Path,
    to: &Path,
    may: impl Fn() -> Result<(), Reason>,
) -> Result<(), Reason> {
    // ERROR_ACCESS_DENIED and ERROR_SHARING_VIOLATION.
    let held = |e: &io::Error| cfg!(windows) && matches!(e.raw_os_error(), Some(5 | 32));
    let mut tries = 0..20;
    loop {
        may()?;
        match fs::rename(from, to) {
            Err(e) if held(&e) && tries.next().is_some() => {
                std::thread::sleep(Duration::from_millis(50));
            }
            done => return done.map_err(|_| Reason::Failed),
        }
    }
}

/// Writes a file that is not there yet, to the disk before this returns.
pub(crate) fn write_new(path: &Path, bytes: &[u8], mode: u32) -> io::Result<()> {
    fill(new_file(path, mode)?, bytes)
}

/// Makes a file that is not there yet.
fn new_file(path: &Path, mode: u32) -> io::Result<fs::File> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(mode);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Foundation::GENERIC_WRITE;
        use windows_sys::Win32::Storage::FileSystem::WRITE_DAC;
        let _ = mode;
        // The second is what giving it an access list takes ([`same_access`]).
        options.access_mode(GENERIC_WRITE | WRITE_DAC);
    }
    options.open(path)
}

/// Writes all of a new file, to the disk before this returns.
fn fill(mut file: fs::File, bytes: &[u8]) -> io::Result<()> {
    file.write_all(bytes)?;
    file.sync_all()
}

/// Gives a new file the permissions of `file`.
fn same_permissions(file: &Path, new: &fs::File) -> io::Result<()> {
    #[cfg(windows)]
    same_access(file, new)?;
    new.set_permissions(fs::metadata(file)?.permissions())
}

/// Gives `to` the access list of the file `from`. A new file has that of its folder, and the
/// user can have closed a settings file to others who may read the folder.
#[cfg(windows)]
fn same_access(from: &Path, to: &fs::File) -> io::Result<()> {
    use std::os::windows::io::AsRawHandle;
    use std::ptr::null_mut;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Authorization::{
        GetSecurityInfo, SE_FILE_OBJECT, SetSecurityInfo,
    };
    use windows_sys::Win32::Security::{
        DACL_SECURITY_INFORMATION, GetSecurityDescriptorControl,
        PROTECTED_DACL_SECURITY_INFORMATION, SE_DACL_PROTECTED,
        UNPROTECTED_DACL_SECURITY_INFORMATION,
    };

    let told = |code: u32| match code {
        0 => Ok(()),
        code => Err(io::Error::from_raw_os_error(code as i32)),
    };
    let from = fs::File::open(from)?;
    let (mut list, mut all) = (null_mut(), null_mut());
    let (mut control, mut revision) = (0, 0);
    // SAFETY: both files are open until the calls returned, every pointer that is written to
    // is to a value here, and a null one stands for what is not asked for. `list` is a part
    // of `all`, which is freed once, after its last use.
    unsafe {
        told(GetSecurityInfo(
            from.as_raw_handle(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            null_mut(),
            null_mut(),
            &mut list,
            null_mut(),
            &mut all,
        ))?;
        let done = match GetSecurityDescriptorControl(all, &mut control, &mut revision) {
            0 => Err(io::Error::last_os_error()),
            _ => {
                // Whether it takes over the folder's list too is not in the list itself.
                let folders = match control & SE_DACL_PROTECTED {
                    0 => UNPROTECTED_DACL_SECURITY_INFORMATION,
                    _ => PROTECTED_DACL_SECURITY_INFORMATION,
                };
                told(SetSecurityInfo(
                    to.as_raw_handle(),
                    SE_FILE_OBJECT,
                    DACL_SECURITY_INFORMATION | folders,
                    null_mut(),
                    null_mut(),
                    list,
                    null_mut(),
                ))
            }
        };
        LocalFree(all);
        done
    }
}

/// Makes a folder and those it is in. One that was not there is for the user alone, as the
/// AI app it is made for can keep more in it later, a sign-in for one.
pub(crate) fn make_folder(path: &Path) -> io::Result<()> {
    let mut folder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        folder.mode(0o700);
    }
    folder.recursive(true).create(path)
}

/// A folder only the user can open. On Windows it is that already, with nothing to set: it
/// is in `%LOCALAPPDATA%`, whose access list lets in the user, the system and the
/// administrators, and what is made in a folder there takes over that list.
fn private_folder(path: &Path) -> io::Result<()> {
    fs::create_dir_all(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

/// The services that run for the store at `path`.
fn services_of<'r>(path: &str, running: &'r [Record]) -> impl Iterator<Item = &'r Record> {
    let of_store = move |r: &&Record| r.store().is_some_and(|store| same_file(store, path));
    running.iter().filter(of_store)
}

/// Every entry of the apps read here that gives a program the whole path of the store at
/// `path` to open, though it may not be known to be CPersona. One that is turned off is
/// among them: it can be turned on.
fn entries_of<'e>(path: &str, all: &'e [App]) -> impl Iterator<Item = &'e Entry> {
    let reads = all.iter().flat_map(|app| &app.reads);
    let entries = reads.flat_map(|read| match read {
        Read::Entries(entries) => entries.as_slice(),
        Read::Absent | Read::Unreadable => &[],
    });
    entries.filter(move |e| opens(e, path))
}

/// Whether an entry of the apps read here, or a service that runs, gives the store at `path`
/// other settings than `mine`, with `home` for `~`.
fn differs_now(all: &[App], running: &[Record], path: &str, mine: &Settings, home: &Path) -> bool {
    services_of(path, running).any(|r| r.differs(mine))
        || entries_of(path, all).any(|e| e.settings(home) != *mine)
}

/// Whether the store at `path` is known to be opened with nothing but its path: nothing
/// gives it another setting now, by the rule connecting goes by, and no entry of another
/// install opens it, or may ([`others_open`]). An entry of CPersona+'s own can give it more
/// too: one that was switched keeps its settings.
pub fn opened_with_its_path_alone(places: &Places, running: &[Record], path: &str) -> bool {
    let (all, home) = (apps(places), &places.home);
    !others_open(places, path) && !differs_now(&all, running, path, &Settings::default(), home)
}

/// Whether the store at `path` is known to be given one of the settings `names`: by an entry
/// of the AI apps, whichever CPersona that starts, or by the service that runs for it. That
/// an entry of another install may give one that is not told here does not count.
pub fn given_any(places: &Places, running: &[Record], path: &str, names: &[&str]) -> bool {
    let gives = |e: &Entry| {
        let not_text = e.more.iter().any(|name| names.contains(&name.as_str()));
        not_text || e.settings(&places.home).has_any(names)
    };
    services_of(path, running).any(|r| r.has_any(names))
        || entries_of(path, &apps(places)).any(gives)
}

/// Whether an entry has a program here open the store at `path`: it gives the program that
/// path as CPersona's store, or has a shell do so. The relay to a server opens none.
fn opens(e: &Entry, path: &str) -> bool {
    let in_words = |arg: &String| arg.contains(DB_PATH) && has_path(arg, path);
    let told = e.var(DB_PATH).filter(|p| Path::new(p).is_absolute());
    let named = told.is_some_and(|store| same_file(store, path));
    e.command.is_some() && !starts_relay(e) && (named || e.args.iter().any(in_words))
}

/// The settings the last service of the store at `path` had, as CPersona noted them; None
/// when it noted none.
fn noted_settings<'a>(noted: &'a [Noted], path: &str) -> Option<&'a Settings> {
    let mut rows = noted.iter().filter(|n| same_file(&n.path, path));
    rows.find_map(|n| n.settings.as_ref())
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

/// Whether a store's file is there.
fn is_there(path: &str) -> bool {
    Path::new(path).is_absolute() && Path::new(path).is_file()
}

/// The store a new entry names. The launcher opens `data/cpersona.db` in whatever folder
/// an AI app starts it in when it is told none, so an entry always names one.
///
/// The one the user chose in the setup (`chosen`) comes before all others while it counts
/// ([`general::chosen_store`]): a new one also before its file is there, as nothing else here
/// tells of it until its first use, and one that was there before only while it still is.
///
/// Without a choice it is a store in use where there is one, so that the AI apps share one
/// memory. The first of these that there is:
///
/// 1. One the AI apps open (`used`): the one whose service runs, else the last used of
///    them, else the first listed. Its file is there, or CPersona+'s own entry names it:
///    that one is only waiting for its first use.
/// 2. The first whose service runs (`running`) and that a setting of an AI app names, be it
///    for one folder only (`named`), else the first whose service runs; but when no setting
///    names that one, and CPersona noted (`noted`) that another was used after it, the last
///    used, as in 4. A service that is never to stop runs on long after anyone used its
///    store. The note is of when the service started, so it says nothing against one in use.
/// 3. The first the AI apps' settings name though its file is not there. It can be long
///    gone, so it comes after those that surely are in use.
/// 4. The last used that CPersona noted, which a user who removed every
///    connection had, if its file is there and it is known to have been used with nothing
///    but its path. A program not read here may still open one used with more, and would be
///    refused once an entry without those settings came first.
/// 5. One of CPersona+'s own (`own_store`).
fn store_to_name(
    chosen: Option<&str>,
    running: &[&str],
    used: &[Used],
    named: &[String],
    noted: &[Noted],
    home: &Path,
) -> String {
    if let Some(chosen) = chosen {
        return chosen.to_owned();
    }
    let (open, not_there): (Vec<_>, Vec<_>) =
        used.iter().partition(|u| u.ours || is_there(&u.path));
    let last_used = || noted.iter().map(|n| n.path.as_str());
    let alone = |path: &str| noted_settings(noted, path).is_some_and(Settings::is_empty);
    let free = |path: &&str| is_there(path) && alone(path);
    let in_use = running
        .iter()
        .find(|runs| named.iter().any(|path| same_file(path, runs)));
    let runs = in_use.or(running.first()).copied();
    let used_since = runs
        .filter(|_| in_use.is_none())
        .and_then(|runs| last_used().position(|path| same_file(path, runs)))
        .and_then(|before| last_used().take(before).find(free));
    running
        .iter()
        .copied()
        .chain(last_used())
        .find_map(|path| open.iter().find(|u| same_file(&u.path, path)))
        .or(open.first())
        .map(|u| u.path.as_str())
        .or(used_since)
        .or(runs)
        .or(not_there.first().map(|u| u.path.as_str()))
        .or_else(|| last_used().find(free))
        .map_or_else(|| own_store(noted, home, |_| true), str::to_owned)
}

/// CPersona+'s own store, in CPersona's folder: `memory.db`, or the next name when that
/// one is noted with settings an entry does not carry, or is not `free`.
fn own_store(noted: &[Noted], home: &Path, free: impl Fn(&str) -> bool) -> String {
    let folder = home.join(".cpersona");
    let names = (2..).map(|n| format!("memory-{n}.db"));
    std::iter::once("memory.db".to_owned())
        .chain(names)
        .map(|name| folder.join(name).to_string_lossy().into_owned())
        .find(|path| free(path) && noted_settings(noted, path).is_none_or(Settings::is_empty))
        .expect("the names do not end")
}

/// The store the app's connections use, by [`store_to_name`]. `running` has the service
/// the memory screens read from first.
pub fn store_in_use(
    places: &Places,
    running: &[Record],
    noted: &[Noted],
    chosen: Option<&Chosen>,
) -> String {
    let running: Vec<_> = running.iter().filter_map(Record::store).collect();
    store_to_name(
        chosen.map(|chosen| chosen.path.as_str()),
        &running,
        &stores_in_use(places),
        &configured_stores(places),
        noted,
        &places.home,
    )
}

/// The stores the setup has the user choose between.
#[derive(Debug, PartialEq)]
pub struct Offered {
    /// The one that is there; None when none is, and there is no choice then.
    pub existing: Option<String>,
    /// The path a new one gets. A file is there only when this one was chosen before and has
    /// been made since.
    pub new: String,
}

/// The stores to choose between, with `chosen` the choice made before. The new store of that
/// choice stays the new one, whether it waits for its first use or was made meanwhile: a
/// setup that goes back after it failed offers the same two, so that the one that was there
/// before can still be chosen. Where no other store is left, it is the one that is there.
pub fn stores_to_offer(
    places: &Places,
    running: &[Record],
    noted: &[Noted],
    chosen: Option<&Chosen>,
) -> Offered {
    let new = chosen.and_then(|chosen| chosen.new.as_deref());
    let there = chosen.map(|chosen| chosen.path.as_str());
    let there = there.filter(|path| Some(*path) != new);
    let another = |path: &str| new.is_none_or(|new| !same_file(path, new));
    let running: Vec<_> = running.iter().filter_map(Record::store).collect();
    let running: Vec<_> = running.into_iter().filter(|path| another(path)).collect();
    let mut used = stores_in_use(places);
    used.retain(|u| another(&u.path));
    let mut others = noted.to_vec();
    others.retain(|n| another(&n.path));
    let named = configured_stores(places);
    let found = store_to_name(there, &running, &used, &named, &others, &places.home);
    let (existing, new) = match new {
        _ if is_there(&found) && another(&found) => (Some(found), new),
        Some(made) if is_there(made) => (Some(made.to_owned()), None),
        _ => (None, new),
    };
    // A link that leads nowhere is in the way of a new file too.
    let free = |path: &str| fs::symlink_metadata(path).is_err();
    Offered {
        existing,
        new: new.map_or_else(|| own_store(noted, &places.home, free), str::to_owned),
    }
}

/// The AI apps whose settings are being changed.
#[derive(Default)]
pub struct Changing(Mutex<Vec<String>>);

/// One app's turn, given up when this is dropped.
struct Turn<'a> {
    changing: &'a Changing,
    id: &'a str,
}

impl Changing {
    /// Whether any app's settings are being changed.
    pub fn any(&self) -> bool {
        !self.0.lock().unwrap().is_empty()
    }

    /// The turn to change `id`'s settings; None while another change of them runs.
    fn turn<'a>(&'a self, id: &'a str) -> Option<Turn<'a>> {
        let mut ids = self.0.lock().unwrap();
        if ids.iter().any(|i| i == id) {
            return None;
        }
        ids.push(id.to_owned());
        Some(Turn { changing: self, id })
    }
}

impl Drop for Turn<'_> {
    fn drop(&mut self) {
        self.changing.0.lock().unwrap().retain(|i| i != self.id);
    }
}

/// Runs `work` with this computer's own places.
fn on_this_computer<T>(
    app: &tauri::AppHandle,
    work: impl FnOnce(&Connector) -> T,
) -> Result<T, String> {
    let home = app
        .path()
        .home_dir()
        .map_err(|_| "the home folder could not be found".to_string())?;
    let data = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "the app's data folder could not be found".to_string())?;
    let (launcher, installed) = provision::launcher(app)?;
    let package = provision::package(app);
    let mut places = Places::of_this_computer(home.clone());
    places.launcher = Some(launcher);
    let running = crate::running_services(app);
    let noted = processes::noted(&processes::stores_path(&home));
    let chosen = general::chosen_store(app);
    let store = store_in_use(&places, &running, &noted, chosen.as_ref());
    let remotes = remotes::commands::ids(app);
    let env = provision::inherited();
    Ok(work(&Connector {
        sys: &Host,
        places: &places,
        set_up: installed.is_some(),
        version: &installed.unwrap_or_else(|| Wanted::shipped().cpersona),
        store: &store,
        chosen: chosen.is_some(),
        running: &running,
        noted: &noted,
        copies: &data.join("settings-copies"),
        marketplace: &data.join("marketplace"),
        remotes: &remotes,
        package: package
            .as_ref()
            .map(|(dir, version)| (dir.as_path(), version.as_str())),
        shell: Some(&login_shell()),
        env: &env,
    }))
}

/// Every AI app's row.
pub fn rows(app: &tauri::AppHandle) -> Result<Vec<Row>, String> {
    on_this_computer(app, |c| c.rows())
}

/// Runs one change of an AI app's settings, and then has the tray read them again.
async fn change(
    app: tauri::AppHandle,
    id: String,
    work: impl FnOnce(&Connector, &str) -> Result<Row, Failure> + Send + 'static,
) -> Result<Row, Failure> {
    let told = app.clone();
    let done = tauri::async_runtime::spawn_blocking(move || {
        let changing = app.state::<Changing>();
        let _turn = changing.turn(&id).ok_or(Reason::Busy)?;
        on_this_computer(&app, |c| work(c, &id)).unwrap_or(Err(Reason::Failed.into()))
    })
    .await
    .unwrap_or(Err(Reason::Failed.into()));
    // One that failed can have changed them too.
    tray::settings_changed(&told);
    done
}

/// Adds CPersona+'s entry to one AI app's settings, and the plugin to one that takes it,
/// and answers with its row as the settings then read. `plugin` is the one its row showed:
/// another marketplace's is removed only when the user was shown it. `to` is the CPersona the
/// app is to use from then on; without it an entry that is there stays what it is, and a new
/// one is for the store on this computer.
#[tauri::command]
pub async fn connect_app(
    app: tauri::AppHandle,
    id: String,
    plugin: Option<plugin::Plugin>,
    to: Option<Target>,
) -> Result<Row, Failure> {
    change(app, id, move |c, id| c.connect(id, plugin, to.as_ref())).await
}

/// Removes CPersona+'s entry from one AI app's settings, and its plugin, and answers with
/// its row as the settings then read.
#[tauri::command]
pub async fn disconnect_app(app: tauri::AppHandle, id: String) -> Result<Row, Failure> {
    change(app, id, |c, id| c.disconnect(id)).await
}

#[cfg(test)]
pub(crate) mod tests;
