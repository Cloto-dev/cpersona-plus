//! What the first-run screens ask besides the setup itself: which store the app's
//! connections use, how its records are searched, and its service.
//!
//! One place names that store, [`connections::write::store_in_use`]: from the user's choice,
//! which `settings.json` keeps, else from what is on this computer. All the rest here is
//! asked of the store it names. The choice is written before the setup goes on, so the AI
//! apps' rows, the entries, the service and a setup that is resumed all follow it.
//!
//! CPersona refuses the clients of a store whose settings differ. The AI apps the setup
//! connects give a store [`settings`] and nothing else, and two rules follow from that:
//!
//! - What the setup says of a store is read from [`settings`] and from the packages it
//!   installs ([`embeds`]), unless an entry of an AI app, or the service that runs for it,
//!   is known to give a setting of the search ([`of_the_search`]). Such an entry is another
//!   install's, or one that was switched from it and kept its settings. One that gives the
//!   store's path alone, or does not tell what it gives, leaves the model of use: the
//!   app's CPersona searches the store with it as well.
//! - A service is started here only when it is sure to run with [`settings`]. CPersona's
//!   own `service start` prefers the settings the store's last service ran with, so it is
//!   not used for a store that ran with more either. The start is then left to the first
//!   AI app that uses the store, as it is with a CPersona that has no such command. For a
//!   store the user keeps stopped it is left to them, as that command would lift the hold.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;
use tauri::Manager;

use super::runner::System;
use super::{Call, Env, Host, LOCK, cpersona_call, locks, newer, redacted, with};
use crate::connections::{self, Places, write::Offered};
use crate::general::{self, Chosen};
use crate::processes::{self, Noted, same_file};
use crate::service::{self, Record};
use crate::{AtWork, Work};

/// How a store's records are found, as far as the setup decides it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Search {
    /// By meaning too, once the user agreed to the embedding model: the app's settings and
    /// the packages it installs have them given vectors, and nothing is known to set it
    /// otherwise.
    Vectors,
    /// By their words alone: they have them given none.
    Words,
    /// As the settings have it that the store gets from elsewhere; or, with a CPersona of
    /// the app's that gives no vectors, as another install may have it.
    Others,
}

/// The store the app's connections use, for the setup's first two steps.
#[derive(Debug, PartialEq, Serialize)]
pub struct StoreInUse {
    /// The home folder its path is shortened against.
    pub home: String,
    pub path: String,
    /// Whether its file is there; one that is not is made when it is first used.
    pub exists: bool,
    /// When a server last opened it, from CPersona's list of stores.
    pub last_used: Option<String>,
    pub search: Search,
    /// Whether a store that is given the app's settings alone, as a new one is, has its
    /// records found by meaning too. It tells more than `search` for one set from elsewhere.
    pub embeds: bool,
    /// The store that is there already; None when none is, and there is nothing to choose.
    pub existing: Option<Existing>,
    pub new: New,
}

/// A store that was found, as the choice shows it.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Existing {
    pub path: String,
    pub last_used: Option<String>,
    /// The AI apps whose settings name another store, by their ids. They are not moved, so
    /// they do not share memories with those the setup connects when this one is chosen.
    pub apart: Vec<&'static str>,
}

/// The new store, as the choice shows it.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct New {
    /// The path it gets, or has when it was chosen before.
    pub path: String,
    /// Its file is there: it was chosen before, and made since.
    pub made: bool,
    /// As [`Existing::apart`].
    pub apart: Vec<&'static str>,
}

/// The settings the app gives `store`: its path, and CPersona's defaults for the rest. An
/// AI app's entry carries these, and a service the setup starts is given them.
pub fn settings(store: &str) -> Vec<(&'static str, String)> {
    vec![("CPERSONA_DB_PATH", store.to_owned())]
}

/// The settings that name an embedding mode, and those that name a server for one. CPersona
/// takes the first of the modes that is not empty.
const MODES: [&str; 2] = ["CPERSONA_EMBEDDING_MODE", "EMBEDDING_MODE"];
const SERVERS: [&str; 4] = [
    "CPERSONA_EMBEDDING_URL",
    "EMBEDDING_HTTP_URL",
    "CPERSONA_EMBEDDING_API_URL",
    "EMBEDDING_API_URL",
];

/// The settings that decide how a store is searched: those, and the one by which a server
/// searches for CPersona, which then runs none itself either.
fn of_the_search() -> Vec<&'static str> {
    [&MODES[..], &SERVERS, &["CPERSONA_VECTOR_SEARCH_MODE"]].concat()
}

/// Whether a CPersona installed from `lock` gives the records of a store with `settings`
/// vectors. A mode the settings name decides it. With none, CPersona runs a server itself if
/// the cembedding package is installed beside it, once the user agreed to the model; one
/// without the package gives none, whether or not the model's files are there. A server
/// that is named without a mode is not used, and keeps CPersona from running its own.
///
/// The lock is what a build of the app installs, so what the setup offers changes with it,
/// and there is nothing else to change when it moves to a CPersona that can do more.
fn embeds(settings: &[(&str, String)], lock: &str) -> bool {
    let given = |name: &&str| {
        let mut named = settings
            .iter()
            .filter(|(n, value)| n == name && !value.is_empty());
        named.next().map(|(_, value)| value.as_str())
    };
    match MODES.iter().find_map(given) {
        Some(mode) => mode != "none",
        None => SERVERS.iter().find_map(given).is_none() && locks(lock, "cembedding"),
    }
}

/// How the store's service stands after the setup's last step.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Service {
    Running,
    /// It was not started: it starts when an AI app next uses memory.
    StartsOnUse,
    /// It was not started, and no AI app uses the store: one has to be connected first.
    NoApp,
    /// It was not started, as the user keeps the store stopped until they start it.
    Held,
}

/// What is on this computer that tells the store and what may start its service.
struct Here {
    home: PathBuf,
    store: String,
    last_used: Option<String>,
    existing: Option<Existing>,
    new: New,
    /// The new store's file is there, or an AI app's settings name it.
    new_begun: bool,
    /// The store's service runs.
    runs: bool,
    /// It is of a CPersona older than the one installed, which takes its place when it starts.
    runs_older: bool,
    /// The user keeps the store stopped.
    held: bool,
    /// An AI app's settings name the store, and its CPersona may have a service.
    used: bool,
    /// Neither an AI app's settings nor the service that runs give the store other settings
    /// than the app does, or may.
    ours: bool,
    /// One of them is known to give it a setting of the search.
    search_is_set: bool,
    /// CPersona noted the settings the store's last service ran with.
    noted: bool,
    /// The store's last service ran with more settings than the app gives.
    ran_with_more: bool,
}

impl Here {
    /// `places` has the app's launcher: without it the app's own entries read as another
    /// install's. `running` has the service the memory screens read from first, and `held`
    /// the stores kept stopped. `chosen` is the store the user chose, and `installed` the
    /// version of the CPersona the launcher starts.
    fn of(
        places: &Places,
        running: &[Record],
        noted: &[Noted],
        held: &[String],
        chosen: Option<&Chosen>,
        installed: &str,
    ) -> Here {
        let configured = connections::named_stores(places);
        let store = connections::write::store_in_use(places, running, noted, chosen);
        let Offered { existing, new } =
            connections::write::stores_to_offer(places, running, noted, chosen);
        let last_used = |path: &str| {
            let mut notes = noted.iter().filter(|n| same_file(&n.path, path));
            notes.next().and_then(|n| n.last_used.clone())
        };
        let made = Path::new(&new).is_file();
        let is_it = |path: &str| same_file(path, &store);
        // As CPersona looks: the first of the store's notes that has settings.
        let mut notes = noted.iter().filter(|n| is_it(&n.path));
        let settings = notes.find_map(|n| n.settings.as_ref());
        Here {
            home: places.home.clone(),
            last_used: last_used(&store),
            existing: existing.map(|path| Existing {
                last_used: last_used(&path),
                apart: connections::apps_apart(places, &path),
                path,
            }),
            new_begun: made || configured.iter().any(|c| same_file(&c.path, &new)),
            new: New {
                apart: connections::apps_apart(places, &new),
                path: new,
                made,
            },
            runs: running.iter().filter_map(Record::store).any(is_it),
            runs_older: running
                .iter()
                .filter(|r| r.serves(&store))
                .filter_map(Record::version)
                .any(|version| newer(installed, version)),
            held: held.iter().any(|h| is_it(h)),
            used: configured.iter().any(|c| !c.old && is_it(&c.path)),
            ours: connections::write::opened_with_its_path_alone(places, running, &store),
            search_is_set: connections::write::given_any(places, running, &store, &of_the_search()),
            noted: settings.is_some(),
            ran_with_more: settings.is_some_and(|settings| !settings.is_empty()),
            store,
        }
    }

    /// With the launcher of the CPersona the app sets up.
    fn look(app: &tauri::AppHandle) -> Result<(Here, PathBuf), String> {
        let home = app.path().home_dir().map_err(|e| e.to_string())?;
        let (launcher, installed) = super::launcher(app)?;
        let installed = installed.unwrap_or_else(|| super::Wanted::shipped().cpersona);
        let noted = processes::noted(&processes::stores_path(&home));
        let mut places = Places::of_this_computer(home);
        places.launcher = Some(launcher.clone());
        let held = processes::held(&service::service_dir(&places.home));
        let chosen = general::chosen_store(app);
        let running = crate::running_services(app);
        let here = Here::of(
            &places,
            &running,
            &noted,
            &held,
            chosen.as_ref(),
            &installed,
        );
        Ok((here, launcher))
    }

    /// `lock` pins what the setup installs.
    fn in_use(&self, lock: &str) -> StoreInUse {
        let embeds = embeds(&settings(&self.store), lock);
        let search = match (embeds, self.ours) {
            _ if self.search_is_set => Search::Others,
            (true, _) => Search::Vectors,
            (false, true) => Search::Words,
            (false, false) => Search::Others,
        };
        StoreInUse {
            home: self.home.to_string_lossy().into_owned(),
            exists: Path::new(&self.store).is_file(),
            path: self.store.clone(),
            last_used: self.last_used.clone(),
            search,
            embeds,
            existing: self.existing.clone(),
            new: self.new.clone(),
        }
    }

    /// The choice of the store at `path`; None unless it is one of those to choose between, or
    /// the one the setup shows where there is none to choose from. That one is kept too: what
    /// comes to run later would else be taken for the store the setup told the user of.
    fn choice(&self, path: &str) -> Option<Chosen> {
        let Some(there) = self.existing.as_ref() else {
            return (path == self.store).then(|| Chosen {
                path: path.to_owned(),
                new: Some(path.to_owned()),
            });
        };
        // Something came of a new store the user turns from: an AI app the setup connected
        // names it, or made it. It is not taken for one that was there before, nor left for
        // yet another one if they turn back.
        let new = path == self.new.path || (path == there.path && self.new_begun);
        (new || path == there.path).then(|| Chosen {
            path: path.to_owned(),
            new: new.then(|| self.new.path.clone()),
        })
    }

    /// Has the store's service running with `launcher`'s CPersona, unless that has to be
    /// left to the user, who keeps it stopped, or to the first AI app that uses it.
    /// `runs_yet` looks again whether one runs.
    fn start(
        &self,
        sys: &dyn System,
        launcher: &Path,
        env: &Env,
        runs_yet: impl Fn() -> bool,
    ) -> Result<Service, String> {
        let with_the_apps_settings = self.ours && !self.ran_with_more;
        if self.held && !self.runs {
            Ok(Service::Held)
        } else if self.runs_older && self.noted && !self.held {
            // It starts with the settings the older one had. One that does not make way, as in
            // the middle of a long request, goes on until an AI app that was started again
            // takes its place.
            match start(sys, &start_call(launcher, env, &self.store)) {
                Err(why) if !runs_yet() => Err(why),
                _ => Ok(Service::Running),
            }
        } else if self.runs
            || (with_the_apps_settings && start(sys, &start_call(launcher, env, &self.store))?)
        {
            Ok(Service::Running)
        } else if self.used {
            Ok(Service::StartsOnUse)
        } else {
            Ok(Service::NoApp)
        }
    }
}

/// Which store the app's connections use. Nothing is opened or made.
#[tauri::command]
pub async fn setup_store(app: tauri::AppHandle) -> Result<StoreInUse, String> {
    tauri::async_runtime::spawn_blocking(move || Ok(Here::look(&app)?.0.in_use(LOCK)))
        .await
        .map_err(|e| e.to_string())?
}

/// Keeps the user's choice of the store at `path`, and answers as [`setup_store`] then does.
/// Only a store that is offered now is taken: a file can have come to the path of the new one
/// since the screen showed it.
#[tauri::command]
pub async fn setup_choose_store(app: tauri::AppHandle, path: String) -> Result<StoreInUse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(choice) = Here::look(&app)?.0.choice(&path) else {
            return Err("the store is not offered any more".into());
        };
        general::choose_store(&app, choice)?;
        let now = Here::look(&app)?.0.in_use(LOCK);
        if now.path == path {
            Ok(now)
        } else {
            Err("the choice could not be kept".into())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// How long `cpersona service start` may run. It ends by itself: it waits up to two
/// minutes for each lock of the store's service, and up to a minute each for a service of
/// an earlier version to stop and for the new one to answer. This only ends one that
/// hangs.
const START_LIMIT: Duration = Duration::from_secs(15 * 60);

/// Starts `store`'s service with the settings the app gives it, which CPersona takes from
/// the environment, as it takes a client's, when it noted none for the store.
fn start_call(launcher: &Path, inherited: &Env, store: &str) -> Call {
    let words = ["service", "start", store];
    let mut call = cpersona_call(launcher, inherited, &words, START_LIMIT);
    for (name, value) in settings(store) {
        call.env = with(call.env, &[(name, value.as_ref())]);
    }
    call
}

/// Runs `call`; whether the service runs now. A CPersona without the command answers with
/// the usage of `cpersona service`; one that knows no settings for the store says that and
/// starts nothing. Of a failure only the first line is passed on: the last lines of the
/// service's log follow.
fn start(sys: &dyn System, call: &Call) -> Result<bool, String> {
    let out = sys
        .run(call, &mut |_| {}, &mut || {})
        .map_err(|e| format!("CPersona could not be started: {e}"))?;
    if out.success {
        Ok(true)
    } else if out.stderr.contains("usage: cpersona service")
        || out.stderr.contains("no settings are noted for it")
    {
        Ok(false)
    } else {
        let line = out.stderr.lines().next().unwrap_or_default();
        Err(redacted(line.trim_end_matches("; last lines:")))
    }
}

/// Has the service of the store the app uses running, unless that has to be left to the
/// user or to the first AI app that uses it.
#[tauri::command]
pub async fn setup_service(app: tauri::AppHandle) -> Result<Service, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let at_work = app.state::<AtWork>();
        let _starts = at_work.begin(Work::Service);
        let (here, launcher) = Here::look(&app)?;
        let env: Vec<_> = std::env::vars_os().collect();
        here.start(&Host, &launcher, &env, || {
            let running = crate::running_services(&app);
            running.iter().any(|r| r.serves(&here.store))
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::ffi::OsString;
    use std::io;

    use super::super::Platform;
    use super::super::runner::Output;
    use super::*;

    const LAUNCHER: &str = "/app/bin/cpersona";
    const DB_PATH: &str = "CPERSONA_DB_PATH";
    /// A lock whose CPersona has no package to run the model with, though it names it for an
    /// extra, and one that installs the package.
    const PLAIN: &str = "\
version = 1\n\
[[package]]\nname = \"cpersona\"\nversion = \"2.7.0\"\n\
[package.metadata]\nrequires-dist = [{ name = \"cembedding\", marker = \"extra == 'local'\" }]\n";
    const EMBEDDING: &str = "\
version = 1\n\
[[package]]\nname = \"cembedding\"\nversion = \"0.9.3\"\n\
[[package]]\nname = \"cpersona\"\nversion = \"2.7.0\"\n";

    /// A temporary home folder, removed when the test ends.
    struct Home(PathBuf);

    impl Home {
        fn new(name: &str) -> Home {
            let dir =
                std::env::temp_dir().join(format!("cpp-first-run-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(dir.join(".cursor")).unwrap();
            Home(dir)
        }

        /// `name` in the home folder, spelled as the system does.
        fn path(&self, name: &str) -> String {
            let path = name
                .split('/')
                .fold(self.0.clone(), |at, part| at.join(part));
            path.to_string_lossy().into_owned()
        }

        /// A store's file, which is there.
        fn store(&self, name: &str) -> String {
            std::fs::write(self.0.join(name), b"").unwrap();
            self.path(name)
        }

        /// Writes Cursor's settings, with an entry for `store` that starts `command`.
        fn entry(&self, command: &str, store: &str) {
            self.entry_with(command, store, serde_json::json!({}));
        }

        /// As [`Home::entry`], for an entry that gives these environment variables too.
        fn entry_with(&self, command: &str, store: &str, mut env: serde_json::Value) {
            env[DB_PATH] = store.into();
            let entry = serde_json::json!({"mcpServers": {"cpersona": {
                "command": command, "args": ["cpersona"], "env": env,
            }}});
            std::fs::write(self.0.join(".cursor/mcp.json"), entry.to_string()).unwrap();
        }

        fn here(&self, running: &[Record], noted: &[Noted]) -> Here {
            self.here_holding(running, noted, &[])
        }

        /// As [`Home::here`], where the user keeps the stores `held` stopped.
        fn here_holding(&self, running: &[Record], noted: &[Noted], held: &[String]) -> Here {
            let places = Places {
                launcher: Some(LAUNCHER.into()),
                ..Places::under(Platform::HERE, &self.0, self.0.clone())
            };
            let chosen = general::chosen(&self.settings());
            Here::of(&places, running, noted, held, chosen.as_ref(), "2.7.1")
        }

        /// The file that keeps the choice.
        fn settings(&self) -> PathBuf {
            self.0.join("data/settings.json")
        }

        /// The user chooses the store at `path`, which has to be offered.
        fn choose(&self, path: &str, noted: &[Noted]) {
            let choice = self.here(&[], noted).choice(path).expect(path);
            general::choose(&self.settings(), choice).unwrap();
        }
    }

    impl Drop for Home {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// The service that runs for `store`, started with these settings.
    fn service(store: &str, settings: &[&str]) -> Record {
        let settings = settings.iter().map(|name| (*name, "0123456789abcdef"));
        serde_json::from_value(serde_json::json!({
            "store": store, "port": 1, "token": "fixture-token-value", "proof": 1,
            "settings": settings.collect::<std::collections::BTreeMap<_, _>>(),
        }))
        .unwrap()
    }

    /// A store CPersona noted, and whether its last service had settings besides its path.
    fn noted(path: &str, configured: Option<bool>) -> Noted {
        let more = |more: bool| more.then(|| ("EMBEDDING_MODE".to_owned(), "http".to_owned()));
        Noted {
            path: path.into(),
            last_used: Some("2026-12-20T10:00:00+00:00".into()),
            settings: configured.map(|c| more(c).into_iter().collect()),
        }
    }

    /// Notes the call it is given, and ends as it is told.
    struct Ends {
        with: fn() -> io::Result<Output>,
        called: RefCell<Option<Call>>,
    }

    impl Ends {
        fn new(with: fn() -> io::Result<Output>) -> Ends {
            Ends {
                with,
                called: RefCell::new(None),
            }
        }
    }

    impl System for Ends {
        fn run(
            &self,
            call: &Call,
            _line: &mut dyn FnMut(&str),
            _tick: &mut dyn FnMut(),
        ) -> io::Result<Output> {
            *self.called.borrow_mut() = Some(call.clone());
            (self.with)()
        }

        fn in_use(&self, _dir: &Path) -> bool {
            true
        }
    }

    fn done() -> io::Result<Output> {
        Ok(Output {
            success: true,
            ..Output::default()
        })
    }

    fn said(stderr: &str) -> io::Result<Output> {
        Ok(Output {
            success: false,
            stdout: Vec::new(),
            stderr: stderr.into(),
        })
    }

    /// As CPersona 2.7.0b1, which has no `start`, answers.
    fn no_start() -> io::Result<Output> {
        said("usage: cpersona service [list | stop [KEY]]")
    }

    /// How `here`'s service stands after the setup, where CPersona starts any it is asked
    /// to, and the store it was asked to start, by its name and by the setting given.
    fn started(here: &Here) -> (Service, Option<(String, String)>) {
        let sys = Ends::new(done);
        let service = here.start(&sys, Path::new(LAUNCHER), &[], || true).unwrap();
        let call = sys.called.take().map(|call| {
            assert_eq!(call.args[..2], ["service", "start"]);
            let text = |text: &OsString| text.to_string_lossy().into_owned();
            let given = call.env.iter().find(|(name, _)| name == DB_PATH);
            (text(&call.args[2]), text(&given.unwrap().1))
        });
        (service, call)
    }

    /// Its service was started, with the app's settings.
    fn with_ours(store: &str) -> (Service, Option<(String, String)>) {
        (Service::Running, Some((store.into(), store.into())))
    }

    #[test]
    fn the_store_that_is_shown_is_the_one_that_is_started() {
        let home = Home::new("one-store");
        let (screens, connected) = (home.store("screens.db"), home.store("connected.db"));
        // The memory screens read a store that no AI app read here uses, and Cursor is
        // connected to another one.
        home.entry(LAUNCHER, &connected);
        let runs = service(&screens, &[DB_PATH]);
        let here = home.here(std::slice::from_ref(&runs), &[]);
        assert_eq!(here.in_use(PLAIN).path, connected);
        // That the other one's service runs says nothing of this one's.
        assert_eq!(started(&here), with_ours(&connected));
        let here = home.here(&[runs, service(&connected, &[DB_PATH])], &[]);
        assert_eq!(here.in_use(PLAIN).path, connected);
        assert_eq!(started(&here), (Service::Running, None));
    }

    #[test]
    fn the_store_that_was_chosen_is_the_one_that_is_shown_and_started() {
        let home = Home::new("choice");
        let there = home.store("there.db");
        let notes = [noted(&there, Some(false))];
        // Nothing to choose, as no store is there.
        assert_eq!(home.here(&[], &[]).in_use(PLAIN).existing, None);
        home.entry(LAUNCHER, &there);
        std::fs::create_dir_all(home.0.join(".codex")).unwrap();
        let codex = |more: &str| {
            let text = format!(
                "[mcp_servers.cpersona]\ncommand = \"uvx\"\nargs = [\"cpersona\"]\n\
                 env = {{ {DB_PATH} = {there:?} }}\n{more}"
            );
            std::fs::write(home.0.join(".codex/config.toml"), text).unwrap();
        };
        codex("");
        let new = home.path(".cpersona/memory.db");
        let shown = home.here(&[], &notes).in_use(PLAIN);
        assert_eq!((&shown.path, &shown.new.path), (&there, &new));
        let existing = Existing {
            path: there.clone(),
            last_used: noted("", None).last_used,
            apart: vec![],
        };
        assert_eq!(shown.existing, Some(existing.clone()));
        assert_eq!(shown.new.apart, ["codex", "cursor"]);
        // An entry that is turned off uses nothing.
        codex("enabled = false\n");
        let off = home.here(&[], &notes).in_use(PLAIN);
        assert_eq!(
            (off.existing, off.new.apart),
            (Some(existing), vec!["cursor"])
        );

        // The new one: it has its own service, and no last use.
        home.choose(&new, &notes);
        let here = home.here(&[service(&there, &[DB_PATH])], &notes);
        let shown = here.in_use(PLAIN);
        assert_eq!(
            (&shown.path, shown.exists, shown.last_used),
            (&new, false, None)
        );
        assert_eq!(shown.existing.map(|e| e.path), Some(there.clone()));
        assert_eq!(started(&here), with_ours(&new));
        // Back to the one that is there.
        home.choose(&there, &notes);
        let shown = home.here(&[], &notes).in_use(PLAIN);
        assert_eq!((shown.path, shown.new.path), (there, new));
        // No other path is taken.
        let other = home.here(&[], &notes).choice(&home.path("other.db"));
        assert_eq!(other, None);
    }

    #[test]
    fn a_service_of_an_older_cpersona_gives_way_to_the_one_installed() {
        let home = Home::new("older");
        let store = home.store("a.db");
        home.choose(&store, &[noted(&store, Some(false))]);
        let running = |store: &str, version: &str| -> Record {
            serde_json::from_value(serde_json::json!({
                "store": store, "port": 1, "token": "fixture-token-value", "proof": 1,
                "version": version,
            }))
            .unwrap()
        };
        let of = |version: &str, configured: Option<bool>| {
            let (other, runs) = (running("/other.db", "2.7.0"), running(&store, version));
            started(&home.here(&[other, runs], &[noted(&store, configured)]))
        };
        // The one installed is 2.7.1. CPersona starts it with the settings noted, whatever
        // they are.
        assert_eq!(of("2.7.0b1", Some(false)), with_ours(&store));
        assert_eq!(of("2.7.0b1", Some(true)), with_ours(&store));
        for same_or_newer in ["2.7.1", "2.8.0"] {
            assert_eq!(of(same_or_newer, Some(false)), (Service::Running, None));
        }
        // One the user keeps stopped runs because of an AI app that does not know that: the
        // start would lift the stop.
        let runs = [running(&store, "2.7.0b1")];
        let noted_so = [noted(&store, Some(false))];
        let held = home.here_holding(&runs, &noted_so, std::slice::from_ref(&store));
        assert_eq!(started(&held), (Service::Running, None));
        // One that does not make way goes on; that nothing runs any more is a failure.
        let here = home.here(&runs, &noted_so);
        let refused = |yet: bool| {
            let sys = Ends::new(|| said("it was asked to stop and has not stopped yet"));
            here.start(&sys, Path::new(LAUNCHER), &[], || yet)
        };
        assert_eq!(refused(true), Ok(Service::Running));
        assert!(refused(false).is_err());
        // Without them it would be started with the app's, which may not be the ones.
        assert_eq!(of("2.7.0b1", None), (Service::Running, None));
    }

    #[test]
    fn an_app_whose_cpersona_has_no_service_starts_none() {
        let home = Home::new("old-app");
        let store = home.store("a.db");
        let entry = |package: &str| {
            let entry = serde_json::json!({"mcpServers": {"cpersona": {
                "command": "uvx", "args": [package], "env": {DB_PATH: store},
            }}});
            std::fs::write(home.0.join(".cursor/mcp.json"), entry.to_string()).unwrap();
            started(&home.here(&[], &[noted(&store, Some(false))]))
        };
        assert_eq!(entry("cpersona"), (Service::StartsOnUse, None));
        assert_eq!(entry("cpersona@2.6.9"), (Service::NoApp, None));
    }

    #[test]
    fn the_store_shown_where_there_is_none_to_choose_from_is_kept_too() {
        let home = Home::new("only");
        let new = home.path(".cpersona/memory.db");
        assert_eq!(home.here(&[], &[]).choice(&home.path("other.db")), None);
        home.choose(&new, &[]);
        // Another store comes to be, and is used after: the setup's stays the one in use.
        let other = home.path("other.db");
        std::fs::write(&other, "").unwrap();
        let notes = [noted(&other, Some(false))];
        let here = home.here(&[], &notes);
        assert_eq!(here.store, new);
        assert_eq!(here.in_use(PLAIN).existing.map(|e| e.path), Some(other));
    }

    #[test]
    fn the_apps_on_another_store_are_told_for_each_of_the_two() {
        let home = Home::new("apart");
        let there = home.store("there.db");
        let notes = [noted(&there, Some(false))];
        let new = home.path(".cpersona/memory.db");
        let code = |stores: &[&str]| {
            let entries = stores.iter().enumerate().map(|(i, store)| {
                let env = serde_json::json!({DB_PATH: store});
                let entry = serde_json::json!({"command": "uvx", "args": ["cpersona"], "env": env});
                (format!("cpersona-{i}"), entry)
            });
            let servers: serde_json::Map<_, _> = entries.collect();
            let text = serde_json::json!({"mcpServers": servers}).to_string();
            std::fs::write(home.0.join(".claude.json"), text).unwrap();
        };
        let apart = || {
            let shown = home.here(&[], &notes).in_use(PLAIN);
            (shown.existing.unwrap().apart, shown.new.apart)
        };
        // Cursor was connected to the new store by a run that failed, and the user goes back.
        code(&[&there]);
        home.choose(&new, &notes);
        home.entry(LAUNCHER, &new);
        home.choose(&there, &notes);
        assert_eq!(apart(), (vec!["cursor"], vec!["code"]));
        // One on a third store shares with neither, and one that has two with one of them.
        code(&[&home.path("other.db")]);
        assert_eq!(apart(), (vec!["code", "cursor"], vec!["code"]));
        code(&[&home.path("other.db"), &there]);
        assert_eq!(apart(), (vec!["cursor"], vec!["code"]));
        // Nothing is said of an entry that does not tell its store.
        code(&["memory.db"]);
        assert_eq!(apart(), (vec!["cursor"], vec![]));
    }

    #[test]
    fn a_new_store_that_was_made_stays_the_new_one_when_the_choice_is_made_again() {
        let home = Home::new("again");
        let there = home.store("there.db");
        let notes = [noted(&there, Some(false))];
        let own = |name: &str| home.path(&format!(".cpersona/{name}"));
        let (new, next) = (own("memory.db"), own("memory-2.db"));
        let offered = || {
            let shown = home.here(&[], &notes).in_use(PLAIN);
            let existing = shown.existing.map(|e| e.path);
            (shown.path, existing, shown.new.path, shown.new.made)
        };
        let both = |path: &str, made| (path.to_owned(), Some(there.clone()), new.clone(), made);
        home.choose(&new, &notes);
        assert_eq!(offered(), both(&new, false));
        // The setup connected an app to it before it failed, and the user goes back and forth.
        home.entry(LAUNCHER, &new);
        for made in [false, true] {
            if made {
                std::fs::create_dir_all(home.0.join(".cpersona")).unwrap();
                home.store(".cpersona/memory.db");
            }
            for path in [&there, &new] {
                home.choose(path, &notes);
                assert_eq!(offered(), both(path, made));
            }
        }
        // It is the one that is there once the other is gone.
        std::fs::remove_file(&there).unwrap();
        let alone = (new.clone(), Some(new.clone()), next.clone(), false);
        assert_eq!(offered(), alone);
        home.store("there.db");

        // Nothing came of one that was only chosen, so what comes to its path is not it.
        std::fs::remove_file(home.0.join(".cursor/mcp.json")).unwrap();
        std::fs::remove_file(&new).unwrap();
        for path in [&new, &there] {
            home.choose(path, &notes);
        }
        home.store(".cpersona/memory.db");
        assert_eq!(offered(), (there.clone(), Some(there), next, false));
    }

    #[test]
    fn a_service_is_started_only_when_it_is_sure_to_run_with_the_apps_settings() {
        let home = Home::new("ours");
        // Before any AI app is connected.
        let new = home.path(".cpersona/memory.db");
        assert_eq!(started(&home.here(&[], &[])), with_ours(&new));

        let store = home.store("s.db");
        home.entry(LAUNCHER, &store);
        for (configured, starts) in [(None, true), (Some(false), true), (Some(true), false)] {
            // CPersona starts it with what its last service had, whatever it is given.
            let here = home.here(&[], &[noted(&store, configured)]);
            let wanted = match starts {
                true => with_ours(&store),
                false => (Service::StartsOnUse, None),
            };
            assert_eq!(started(&here), wanted, "{configured:?}");
        }
        // Another store's note says nothing of this one, and of its own notes the first
        // that has settings tells.
        let other = noted(&home.store("other.db"), Some(true));
        let own = |configured| noted(&store, configured);
        let here = home.here(&[], &[other, own(None), own(Some(false)), own(Some(true))]);
        assert_eq!(started(&here), with_ours(&store));

        // Another install's entry can give it settings that are not known here.
        home.entry("uvx", &store);
        let here = home.here(&[], &[noted(&store, Some(false))]);
        assert_eq!(started(&here), (Service::StartsOnUse, None));
    }

    #[test]
    fn an_entry_that_was_switched_gives_the_store_the_settings_it_kept() {
        let home = Home::new("switched");
        let store = home.store("s.db");
        let mode = serde_json::json!({"EMBEDDING_MODE": "http"});
        home.entry_with(LAUNCHER, &store, mode);
        // Its service never ran, or ran before the setting was given.
        for noted in [vec![], vec![noted(&store, Some(false))]] {
            let here = home.here(&[], &noted);
            assert_eq!(here.in_use(PLAIN).search, Search::Others);
            assert_eq!(started(&here), (Service::StartsOnUse, None));
        }
        // What describes the connection alone is no setting of the store.
        let surface = serde_json::json!({"CPERSONA_TOOL_SURFACE": "full"});
        home.entry_with(LAUNCHER, &store, surface);
        let here = home.here(&[], &[]);
        assert_eq!(here.in_use(PLAIN).search, Search::Words);
        assert_eq!(started(&here), with_ours(&store));
    }

    #[test]
    fn settings_that_cannot_be_read_or_do_not_tell_their_store_may_give_it_others() {
        let home = Home::new("may");
        let store = home.store("s.db");
        home.entry(LAUNCHER, &store);
        std::fs::create_dir_all(home.0.join(".codex")).unwrap();
        for (codex, ours) in [
            ("[mcp_servers.notes]\ncommand = \"npx\"\n", true),
            ("[mcp_servers.cpersona\n", false),
            ("[mcp_servers.cpersona]\ncommand = \"uvx\"\n", false),
        ] {
            std::fs::write(home.0.join(".codex/config.toml"), codex).unwrap();
            let here = home.here(&[], &[]);
            assert_eq!((here.store.as_str(), here.ours), (&*store, ours), "{codex}");
        }
    }

    #[test]
    fn another_installs_settings_for_another_store_do_not_keep_this_one_from_starting() {
        let home = Home::new("elsewhere");
        let (mine, theirs) = (home.store("mine.db"), home.path("theirs.db"));
        home.entry(LAUNCHER, &mine);
        std::fs::create_dir_all(home.0.join(".codex")).unwrap();
        let codex = format!(
            "[mcp_servers.cpersona]\ncommand = \"uvx\"\nargs = [\"cpersona\"]\n\
             env = {{ {DB_PATH} = {theirs:?} }}\n"
        );
        std::fs::write(home.0.join(".codex/config.toml"), codex).unwrap();
        let here = home.here(&[], &[noted(&mine, Some(false))]);
        assert_eq!(here.store, mine);
        assert_eq!(started(&here), with_ours(&mine));
    }

    #[test]
    fn a_running_service_is_not_started_again() {
        let home = Home::new("runs");
        for settings in [&[DB_PATH][..], &[DB_PATH, "EMBEDDING_MODE"]] {
            let here = home.here(&[service(&home.path("r.db"), settings)], &[]);
            assert_eq!(started(&here), (Service::Running, None));
        }
    }

    #[test]
    fn a_store_the_user_keeps_stopped_is_not_started() {
        let home = Home::new("held");
        let (store, other) = (home.store("s.db"), home.store("t.db"));
        let held = [store.clone()];
        // Whether an AI app names the store, or only its last use tells of it.
        for used in [false, true] {
            if used {
                home.entry(LAUNCHER, &store);
            }
            let noted = [noted(&store, Some(false))];
            let here = home.here_holding(&[], &noted, &held);
            assert_eq!(here.store, store);
            assert_eq!(started(&here), (Service::Held, None), "{used}");
            // Another store's hold is not this one's.
            let here = home.here_holding(&[], &noted, std::slice::from_ref(&other));
            assert_eq!(started(&here), with_ours(&store), "{used}");
        }
        // One that runs all the same, started by an AI app that does not know the hold.
        let here = home.here_holding(&[service(&store, &[DB_PATH])], &[], &held);
        assert_eq!(started(&here), (Service::Running, None));
        assert_eq!(serde_json::to_value(Service::Held).unwrap(), "held");
    }

    #[test]
    fn a_start_left_to_the_first_use_says_whether_an_ai_app_is_there_to_use_it() {
        let home = Home::new("left");
        let refused = || {
            said(
                "The CPersona service for /s.db was not started: no settings are noted for it, and \
                 a service started with this terminal's settings would refuse the AI apps that use \
                 the store.",
            )
        };
        let store = home.path("s.db");
        for with in [no_start as fn() -> _, refused] {
            let start = || {
                let here = home.here(&[], &[]);
                here.start(&Ends::new(with), Path::new(LAUNCHER), &[], || false)
            };
            for command in [LAUNCHER, "uvx"] {
                home.entry(command, &store);
                assert_eq!(start(), Ok(Service::StartsOnUse), "{command}");
            }
            std::fs::remove_file(home.0.join(".cursor/mcp.json")).unwrap();
            assert_eq!(start(), Ok(Service::NoApp));
        }
    }

    #[test]
    fn a_start_that_fails_says_why_without_a_password_or_the_services_log() {
        let home = Home::new("fails");
        let start = |with| {
            let here = home.here(&[], &[]);
            here.start(&Ends::new(with), Path::new(LAUNCHER), &[], || false)
        };
        assert_eq!(
            start(|| said(
                "The CPersona service for /s.db did not start: proxy http://me:secret@proxy:80 \
                 (log: /l.log); last lines:\na line of the log\nIt is still kept stopped."
            )),
            Err(
                "The CPersona service for /s.db did not start: proxy http://***@proxy:80 \
                 (log: /l.log)"
                    .to_string()
            )
        );
        assert_eq!(
            start(|| Err(io::Error::from(io::ErrorKind::NotFound))),
            Err(format!(
                "CPersona could not be started: {}",
                io::Error::from(io::ErrorKind::NotFound)
            ))
        );
    }

    #[test]
    fn a_start_passes_on_no_setting_of_cpersonas_but_where_it_keeps_what_the_app_reads() {
        let inherited: Vec<(OsString, OsString)> = [
            ("HOME", "/h"),
            ("CPERSONA_DB_PATH", "/other.db"),
            ("CPERSONA_SERVICE_DIR", "/services"),
            ("EMBEDDING_API_KEY", "fixture-key-value"),
        ]
        .map(|(n, v)| (n.into(), v.into()))
        .to_vec();
        let call = start_call(Path::new(LAUNCHER), &inherited, "/s.db");
        assert_eq!(call.program, Path::new(LAUNCHER));
        let named = |name: &str| {
            let mut found = call.env.iter().filter(|(n, _)| n == name);
            let value = found.next().and_then(|(_, v)| v.to_str());
            assert!(found.next().is_none(), "{name} is given twice");
            value
        };
        assert_eq!(named("HOME"), Some("/h"));
        assert_eq!(named("CPERSONA_SERVICE_DIR"), Some("/services"));
        assert_eq!(named(DB_PATH), Some("/s.db"));
        assert_eq!(named("EMBEDDING_API_KEY"), None);
    }

    #[test]
    fn records_get_vectors_by_a_setting_that_names_a_mode_or_the_package_beside_cpersona() {
        let with = |lock, more: &[(&'static str, &str)]| {
            let mut given = settings("/s.db");
            given.extend(more.iter().map(|(name, value)| (*name, value.to_string())));
            embeds(&given, lock)
        };
        for (lock, package) in [(PLAIN, false), (EMBEDDING, true)] {
            assert_eq!(with(lock, &[]), package);
            for name in ["CPERSONA_EMBEDDING_MODE", "EMBEDDING_MODE"] {
                // A mode that is written decides, and an empty one is none.
                assert!(with(lock, &[(name, "http")]), "{name}");
                assert!(!with(lock, &[(name, "none")]), "{name}");
                assert_eq!(with(lock, &[(name, "")]), package, "{name}");
            }
            let both = [
                ("EMBEDDING_MODE", "http"),
                ("CPERSONA_EMBEDDING_MODE", "none"),
            ];
            assert!(!with(lock, &both));
            for name in ["CPERSONA_EMBEDDING_URL", "EMBEDDING_API_URL"] {
                assert!(!with(lock, &[(name, "http")]), "{name}");
            }
        }
        // A lock that cannot be read installs nothing.
        assert!(!with("[[package", &[]));
    }

    #[test]
    fn the_setup_offers_the_model_once_the_lock_installs_what_runs_it() {
        let home = Home::new("lock");
        let told = |running: &[Record], lock| {
            let found = home.here(running, &[]).in_use(lock);
            (found.search, found.embeds)
        };
        // The CPersona this build installs comes with the package.
        assert_eq!(told(&[], LOCK), (Search::Vectors, true));
        assert_eq!(told(&[], PLAIN), (Search::Words, false));
        // One another install opens with its path alone is searched with the model too, by
        // the app's CPersona, and nothing says that its search is set. How it is searched
        // without the model is not known.
        let store = home.store("s.db");
        for command in [LAUNCHER, "uvx"] {
            home.entry(command, &store);
            assert_eq!(told(&[], EMBEDDING), (Search::Vectors, true), "{command}");
        }
        assert_eq!(told(&[], PLAIN), (Search::Others, false));
        // Nor does another setting, or an entry that does not tell its store.
        let more = |name: &str| [service(&store, &[DB_PATH, name])];
        let other = told(&more("CPERSONA_RECALL_LOG"), EMBEDDING);
        assert_eq!(other, (Search::Vectors, true));
        std::fs::create_dir_all(home.0.join(".codex")).unwrap();
        let codex = home.0.join(".codex/config.toml");
        std::fs::write(&codex, "[mcp_servers.cpersona]\ncommand = \"uvx\"\n").unwrap();
        assert_eq!(told(&[], EMBEDDING), (Search::Vectors, true));
        std::fs::remove_file(codex).unwrap();
        // A setting of the search that is known is not the setup's to change.
        for name in of_the_search() {
            let set = (Search::Others, true);
            assert_eq!(told(&more(name), EMBEDDING), set, "{name}");
            for value in [serde_json::json!("http"), serde_json::json!(1)] {
                home.entry_with("uvx", &store, serde_json::json!({ name: value }));
                assert_eq!(told(&[], EMBEDDING), set, "{name}");
            }
            home.entry_with("uvx", &store, serde_json::json!({ name: "" }));
            assert_eq!(told(&[], EMBEDDING), (Search::Vectors, true), "{name}");
            home.entry("uvx", &store);
        }
        // Of another store it says nothing.
        let elsewhere = home.store("t.db");
        home.entry(LAUNCHER, &store);
        let theirs = service(&elsewhere, &[DB_PATH, "EMBEDDING_MODE"]);
        assert_eq!(told(&[theirs], EMBEDDING), (Search::Vectors, true));
    }

    #[test]
    fn a_store_is_searched_as_the_apps_settings_have_it_unless_others_are_given() {
        let home = Home::new("search");
        let search = |running: &[Record], noted: &[Noted]| home.here(running, noted).in_use(PLAIN);
        // The app's settings name no mode, so the setup promises none: neither for a new
        // store nor for one that is there, whatever its last service had.
        assert_eq!(search(&[], &[]).search, Search::Words);
        let store = home.store("s.db");
        home.entry(LAUNCHER, &store);
        for configured in [None, Some(false), Some(true)] {
            let found = search(&[], &[noted(&store, configured)]);
            assert_eq!((found.path, found.search), (store.clone(), Search::Words));
        }
        let runs = service(&store, &[DB_PATH]);
        assert_eq!(search(&[runs], &[]).search, Search::Words);
        // The service that runs for it has more settings, and another store's says nothing.
        let more = [DB_PATH, "EMBEDDING_MODE"];
        assert_eq!(
            search(&[service(&store, &more)], &[]).search,
            Search::Others
        );
        let elsewhere = service(&home.store("t.db"), &more);
        assert_eq!(search(&[elsewhere], &[]).search, Search::Words);
        // Another install's entry can give it more.
        home.entry("uvx", &store);
        assert_eq!(search(&[], &[]).search, Search::Others);
    }

    #[test]
    fn the_store_is_shown_with_its_last_use_and_whether_its_file_is_there() {
        let home = Home::new("shown");
        let store = home.store("s.db");
        let shown = home.here(&[], &[noted(&store, Some(false))]).in_use(PLAIN);
        assert_eq!((&shown.path, shown.exists), (&store, true));
        assert_eq!(shown.last_used, noted("", None).last_used);
        // Another store was used since, but this is the one an AI app opens.
        home.entry("uvx", &store);
        let later = Noted {
            last_used: Some("2026-12-21T10:00:00+00:00".into()),
            ..noted(&home.store("t.db"), None)
        };
        let again = home.here(&[], &[later, noted(&store, None)]).in_use(PLAIN);
        assert_eq!((again.path, again.last_used), (store, shown.last_used));
        std::fs::remove_file(home.0.join(".cursor/mcp.json")).unwrap();
        let new = home.here(&[], &[]).in_use(PLAIN);
        assert_eq!(new.path, home.path(".cpersona/memory.db"));
        assert_eq!((new.exists, new.last_used), (false, None));
    }
}
