//! What the first-run screens ask besides the setup itself: which store the app uses,
//! whether its records get vectors, and its service.
//!
//! No setting of the app names a store. What decides it is, in this order: the service
//! the memory screens read; the AI apps' MCP settings; CPersona's own list of the stores
//! it opened, the last used first. With none of them, it is a new file in CPersona's
//! folder. So the setup shows the store that is used, and offers no choice that nothing
//! would keep.
//!
//! CPersona refuses the clients of a store whose settings differ, so a store whose
//! settings are another install's to give is left as it is. For any other, [`settings`]
//! is all the app gives it, and what the setup says of it is read from there.
//!
//! The service is started by CPersona's own `service start`, which knows the settings the
//! store's service ran with last. Where neither CPersona nor this app knows them, the
//! start is left to the first AI app that uses the store, as it is with a CPersona that
//! has no such command.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;
use tauri::Manager;

use super::runner::System;
use super::{Call, Env, Host, dropped, redacted, this_app, with};
use crate::connections::{self, Places};
use crate::processes::{self, Noted};

/// The store the app uses, for the setup's first two steps.
#[derive(Debug, PartialEq, Serialize)]
pub struct StoreInUse {
    /// The home folder its path is shortened against.
    pub home: String,
    pub path: String,
    /// Whether its file is there; one that is not is made when it is first used.
    pub exists: bool,
    /// When a server last opened it, from CPersona's list of stores.
    pub last_used: Option<String>,
    /// Whether the settings the app gives it have its records given vectors, which is
    /// what the embedding model is for.
    pub embeds: bool,
}

/// The settings the app gives `store`: its path, and CPersona's defaults for the rest.
/// None where another install has settings for it (not `ours`).
fn settings(store: &str, ours: bool) -> Vec<(&'static str, String)> {
    let path = ours.then(|| ("CPERSONA_DB_PATH", store.to_owned()));
    path.into_iter().collect()
}

/// Whether a store with `settings` has its records given vectors. CPersona gives none,
/// and finds records by their words alone, until a setting names a mode; that the model's
/// files are there changes nothing.
fn embeds(settings: &[(&str, String)]) -> bool {
    settings.iter().any(|(name, mode)| {
        ["CPERSONA_EMBEDDING_MODE", "EMBEDDING_MODE"].contains(name)
            && !["", "none"].contains(&mode.as_str())
    })
}

/// The file a store is made in when nothing on this computer names one.
fn new_store(home: &Path) -> PathBuf {
    home.join(".cpersona").join("memory.db")
}

/// The store the app uses: `running`'s, the service the memory screens read; else the
/// one the AI apps' settings name (`configured`), the last used of them; else the first
/// `noted` one, the last used, whose file is still there; else a new one.
fn store_in_use(
    running: Option<String>,
    configured: &[String],
    noted: &[Noted],
    home: &Path,
) -> String {
    let there = |path: &&String| Path::new(path).is_absolute() && Path::new(path).is_file();
    running
        .or_else(|| {
            let mut used = noted.iter();
            used.find_map(|n| {
                let mut configured = configured.iter();
                configured.find(|c| processes::same_file(c, &n.path))
            })
            .or(configured.first())
            .cloned()
        })
        .or_else(|| noted.iter().map(|n| &n.path).find(there).cloned())
        .unwrap_or_else(|| new_store(home).to_string_lossy().into_owned())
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
}

/// What is on this computer that tells the store and what may start its service.
struct Here {
    home: PathBuf,
    runs: bool,
    store: String,
    noted: Vec<Noted>,
    /// An AI app's settings name the store.
    used: bool,
    /// No other install has settings for the store, so the app gives it its own.
    ours: bool,
}

impl Here {
    /// `places` has the app's launcher: without it the app's own entries read as another
    /// install's.
    fn of(places: &Places, running: Option<String>, noted: Vec<Noted>) -> Here {
        let configured = connections::configured_stores(places);
        let runs = running.is_some();
        let store = store_in_use(running, &configured, &noted, &places.home);
        Here {
            home: places.home.clone(),
            runs,
            used: configured.iter().any(|c| processes::same_file(c, &store)),
            ours: !connections::others_open(places, &store),
            store,
            noted,
        }
    }

    /// With the launcher of the CPersona the app sets up.
    fn look(app: &tauri::AppHandle) -> Result<(Here, PathBuf), String> {
        let home = app.path().home_dir().map_err(|e| e.to_string())?;
        let launcher = this_app(app)?.0.launcher();
        let noted = processes::noted(&processes::stores_path(&home));
        let mut places = Places::of_this_computer(home);
        places.launcher = Some(launcher.clone());
        let here = Here::of(&places, crate::running_store(app), noted);
        Ok((here, launcher))
    }

    fn in_use(&self) -> StoreInUse {
        StoreInUse {
            home: self.home.to_string_lossy().into_owned(),
            path: self.store.clone(),
            exists: Path::new(&self.store).is_file(),
            last_used: self
                .noted
                .iter()
                .find(|n| processes::same_file(&n.path, &self.store))
                .and_then(|n| n.last_used.clone()),
            embeds: embeds(&settings(&self.store, self.ours)),
        }
    }

    /// Has the store's service running with `launcher`'s CPersona, unless that has to be
    /// left to the first AI app that uses it.
    fn start(&self, sys: &dyn System, launcher: &Path, env: &Env) -> Result<Service, String> {
        if self.runs || start(sys, &start_call(launcher, env, &self.store, self.ours))? {
            Ok(Service::Running)
        } else if self.used {
            Ok(Service::StartsOnUse)
        } else {
            Ok(Service::NoApp)
        }
    }
}

/// Which store the app uses. Nothing is opened or made.
#[tauri::command]
pub async fn setup_store(app: tauri::AppHandle) -> Result<StoreInUse, String> {
    tauri::async_runtime::spawn_blocking(move || Ok(Here::look(&app)?.0.in_use()))
        .await
        .map_err(|e| e.to_string())?
}

/// How long `cpersona service start` may run. It ends by itself: it waits up to two
/// minutes for each lock of the store's service, and up to a minute each for a service of
/// an earlier version to stop and for the new one to answer. This only ends one that
/// hangs.
const START_LIMIT: Duration = Duration::from_secs(15 * 60);

/// Where CPersona keeps what this app reads too, so both look in the same place when the
/// environment moves them.
const SHARED: [&str; 2] = ["CPERSONA_SERVICE_DIR", "CPERSONA_DASHBOARD_STORES_PATH"];

/// Starts `store`'s service with the settings CPersona noted for it. When it noted none,
/// it takes the app's, if it is given any, as it takes a client's.
fn start_call(launcher: &Path, inherited: &Env, store: &str, ours: bool) -> Call {
    let mut env: Vec<_> = inherited
        .iter()
        .filter(|(n, _)| !dropped(n) || SHARED.iter().any(|shared| n == shared))
        .cloned()
        .collect();
    for (name, value) in settings(store, ours) {
        env = with(env, &[(name, value.as_ref())]);
    }
    Call {
        program: launcher.to_path_buf(),
        args: ["service", "start", store].map(Into::into).to_vec(),
        env,
        limit: Some(START_LIMIT),
    }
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
/// first AI app that uses it.
#[tauri::command]
pub async fn setup_service(app: tauri::AppHandle) -> Result<Service, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (here, launcher) = Here::look(&app)?;
        let env: Vec<_> = std::env::vars_os().collect();
        here.start(&Host, &launcher, &env)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::ffi::OsString;
    use std::io;

    use super::super::runner::Output;
    use super::*;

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

        fn path(&self, name: &str) -> String {
            self.0.join(name).to_string_lossy().into_owned()
        }

        /// A store's file, which is there.
        fn store(&self, name: &str) -> String {
            std::fs::write(self.0.join(name), b"").unwrap();
            self.path(name)
        }

        /// What is found when Cursor's settings hold an entry with `command`, for `store`.
        fn with_entry(&self, command: &str, store: &str) -> Here {
            let entry = serde_json::json!({"mcpServers": {"cpersona": {
                "command": command, "args": ["cpersona"], "env": {"CPERSONA_DB_PATH": store},
            }}});
            std::fs::write(self.0.join(".cursor/mcp.json"), entry.to_string()).unwrap();
            self.here(None, Vec::new())
        }

        fn here(&self, running: Option<String>, noted: Vec<Noted>) -> Here {
            let places = Places {
                home: self.0.clone(),
                app_dirs: Vec::new(),
                bin_dirs: Vec::new(),
                codex_home: None,
                launcher: Some(LAUNCHER.into()),
                protected: Vec::new(),
            };
            Here::of(&places, running, noted)
        }
    }

    impl Drop for Home {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    const LAUNCHER: &str = "/app/bin/cpersona";

    fn noted(path: &str) -> Noted {
        Noted {
            path: path.into(),
            last_used: Some("2026-12-20T10:00:00+00:00".into()),
        }
    }

    #[test]
    fn the_store_is_the_running_ones_then_the_settings_then_the_last_used_then_a_new_one() {
        let home = Home::new("order");
        let gone = home.path("gone.db");
        let (last, older) = (home.store("b.db"), home.store("a.db"));
        // One relative to the folder this runs in, whose file is there.
        let list = [
            noted("Cargo.toml"),
            noted(&gone),
            noted(&last),
            noted(&older),
        ];
        let configured = ["/c.db".to_string(), "/d.db".to_string()];
        let used = |running: Option<&str>, configured: &[String], list: &[Noted]| {
            store_in_use(running.map(str::to_owned), configured, list, &home.0)
        };
        assert_eq!(used(Some("/r.db"), &configured, &list), "/r.db");
        assert_eq!(used(None, &configured, &list), "/c.db");
        // Of two the settings name, the last used.
        assert_eq!(used(None, &[older.clone(), last.clone()], &list), last);
        assert_eq!(used(None, &[], &list), last);
        assert_eq!(
            used(None, &[], &list[..2]),
            home.path(".cpersona/memory.db")
        );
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

    /// The settings of a store that `here`'s service is started with.
    fn given(here: &Here) -> Option<String> {
        let sys = Ends::new(done);
        assert_eq!(
            here.start(&sys, Path::new(LAUNCHER), &[]),
            Ok(Service::Running)
        );
        let call = sys.called.take().unwrap();
        assert_eq!(call.args, ["service", "start", &here.store]);
        let mut env = call.env.iter().filter(|(n, _)| n == "CPERSONA_DB_PATH");
        env.next().map(|(_, v)| v.to_string_lossy().into_owned())
    }

    #[test]
    fn a_store_only_the_apps_own_entries_open_is_started_with_the_apps_settings() {
        let home = Home::new("ours");
        let store = home.path("s.db");
        // Before any AI app is connected, and right after the setup connected one.
        let new = home.here(None, Vec::new());
        assert_eq!(given(&new), Some(home.path(".cpersona/memory.db")));
        assert_eq!(
            given(&home.with_entry(LAUNCHER, &store)),
            Some(store.clone())
        );
        assert_eq!(given(&home.with_entry("uvx", &store)), None);
    }

    #[test]
    fn another_installs_settings_for_another_store_do_not_keep_this_one_from_starting() {
        let home = Home::new("elsewhere");
        let (mine, theirs) = (home.store("mine.db"), home.path("theirs.db"));
        home.with_entry("uvx", &theirs);
        // The store of a service that ran when it was looked for.
        let here = Here {
            runs: false,
            ..home.here(Some(mine.clone()), Vec::new())
        };
        assert_eq!(here.store, mine);
        assert_eq!(given(&here), Some(mine));
    }

    #[test]
    fn a_running_service_is_not_started_again() {
        let home = Home::new("runs");
        let sys = Ends::new(no_start);
        let here = home.here(Some(home.path("r.db")), Vec::new());
        assert_eq!(
            here.start(&sys, Path::new(LAUNCHER), &[]),
            Ok(Service::Running)
        );
        assert!(sys.called.borrow().is_none());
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
            let start = |here: Here| here.start(&Ends::new(with), Path::new(LAUNCHER), &[]);
            for command in [LAUNCHER, "uvx"] {
                let here = home.with_entry(command, &store);
                assert_eq!(start(here), Ok(Service::StartsOnUse), "{command}");
            }
            std::fs::remove_file(home.0.join(".cursor/mcp.json")).unwrap();
            assert_eq!(start(home.here(None, Vec::new())), Ok(Service::NoApp));
        }
    }

    #[test]
    fn a_start_that_fails_says_why_without_a_password_or_the_services_log() {
        let home = Home::new("fails");
        let start = |with| {
            let here = home.here(None, Vec::new());
            here.start(&Ends::new(with), Path::new(LAUNCHER), &[])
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
        for (ours, store) in [(true, Some("/s.db")), (false, None)] {
            let call = start_call(Path::new(LAUNCHER), &inherited, "/s.db", ours);
            assert_eq!(call.program, Path::new(LAUNCHER));
            let named = |name: &str| {
                let mut found = call.env.iter().filter(|(n, _)| n == name);
                let value = found.next().and_then(|(_, v)| v.to_str());
                assert!(found.next().is_none(), "{name} is given twice");
                value
            };
            assert_eq!(named("HOME"), Some("/h"));
            assert_eq!(named("CPERSONA_SERVICE_DIR"), Some("/services"));
            assert_eq!(named("CPERSONA_DB_PATH"), store);
            assert_eq!(named("EMBEDDING_API_KEY"), None);
        }
    }

    #[test]
    fn records_get_vectors_only_by_a_setting_that_names_a_mode() {
        let with =
            |name, mode: &str| embeds(&[("CPERSONA_DB_PATH", "/s.db".into()), (name, mode.into())]);
        for name in ["CPERSONA_EMBEDDING_MODE", "EMBEDDING_MODE"] {
            assert!(with(name, "http"), "{name}");
            assert!(!with(name, "none") && !with(name, ""), "{name}");
        }
        assert!(!with("CPERSONA_EMBEDDING_URL", "http"));
        // The app names none, so the setup promises none.
        let home = Home::new("embeds");
        assert!(!home.here(None, Vec::new()).in_use().embeds);
    }

    #[test]
    fn the_store_is_shown_with_its_last_use_and_whether_its_file_is_there() {
        let home = Home::new("shown");
        let store = home.store("s.db");
        let shown = home.here(None, vec![noted(&store)]).in_use();
        assert_eq!((shown.path, shown.exists), (store, true));
        assert_eq!(shown.last_used, noted("").last_used);
        let new = home.here(None, Vec::new()).in_use();
        assert_eq!(new.path, home.path(".cpersona/memory.db"));
        assert_eq!((new.exists, new.last_used), (false, None));
    }
}
