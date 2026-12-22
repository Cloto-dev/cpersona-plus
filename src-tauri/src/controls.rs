//! What the process screen and the menu bar menu do to a store's service and to the
//! embedding server: pause it, keep a store's service stopped, start it.
//!
//! The app has no way of its own to start or stop a service. Keeping one stopped and
//! starting one is `cpersona service hold` and `start`, run with the CPersona the app set
//! up: the hold is kept by CPersona's clients, and a start takes the settings the store's
//! service last ran with, as one started with this app's would refuse the AI apps that
//! come after it. A pause is the request `cpersona service stop` sends, sent from here: it
//! needs no CPersona set up, and the embedding server, which has no such command, takes
//! the same one. No process is ended by its number.
//!
//! One rule for whatever can go wrong. One act at a time runs on a service, and it is
//! shown as running for as long as it does, in the window and in the menu, also after
//! either was closed. What the service's state is afterwards is never taken from the act:
//! it is looked at. An act that did not do what it was asked is said to have failed, until
//! the service is in that state after all or another act begins.

use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::provision::{self, Output};
use crate::{processes, service, tray};

/// How long a `cpersona service` command may run. It ends by itself: it waits for the
/// locks of a store's service for up to two minutes each, for services of earlier versions
/// to stop and for a new one to answer for up to a minute each. This only keeps one that
/// hangs from being shown as running for ever.
const COMMAND_LIMIT: Duration = Duration::from_secs(15 * 60);
/// How long the command may take to say what it can be asked.
const USAGE_LIMIT: Duration = Duration::from_secs(60);

/// The embedding server's name among the services acts are kept for; a store's is its path.
pub const EMBEDDING: &str = "";

/// What a service can be asked.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Verb {
    /// Stop now; the next use starts it again.
    Pause,
    /// Stop, and stay stopped until it is started.
    Hold,
    Start,
}

impl Verb {
    /// The word `cpersona service` has for it.
    pub fn word(self) -> &'static str {
        match self {
            Verb::Pause => "stop",
            Verb::Hold => "hold",
            Verb::Start => "start",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Stage {
    Doing,
    Failed,
    /// Not done, as a service is having vectors made that the pause would cut off.
    Busy,
}

/// What the app does to a service, or could not do.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Act {
    pub verb: Verb,
    pub stage: Stage,
}

/// The acts, by the service each is for. One that did what it was asked leaves an entry
/// with nothing in it, which keeps its store listed.
#[derive(Default)]
pub struct Acts(Mutex<HashMap<String, Option<Act>>>);

impl Acts {
    /// Run `act`, unless another runs for `target`. `told` is called as it begins and once
    /// it has ended.
    fn run(
        &self,
        target: &str,
        verb: Verb,
        told: impl Fn(),
        act: impl FnOnce() -> Result<(), Stage>,
    ) {
        let doing = Some(Act {
            verb,
            stage: Stage::Doing,
        });
        {
            let mut acts = self.0.lock().unwrap();
            if matches!(acts.get(target), Some(Some(a)) if a.stage == Stage::Doing) {
                return;
            }
            acts.insert(target.to_owned(), doing);
        }
        told();
        let failed = act().err().map(|stage| Act { verb, stage });
        self.0.lock().unwrap().insert(target.to_owned(), failed);
        told();
    }

    /// The act to show for `target`. One that failed is dropped for good once the service
    /// is in the state it asked for (`reached`): by the user's next try, or by itself.
    pub fn of(&self, target: &str, reached: impl Fn(Verb) -> bool) -> Option<Act> {
        let mut acts = self.0.lock().unwrap();
        let act = acts.get_mut(target)?;
        if act.is_some_and(|a| a.stage != Stage::Doing && reached(a.verb)) {
            *act = None;
        }
        *act
    }

    /// The stores the user stopped or started from this app since it began.
    pub fn stores(&self) -> Vec<String> {
        let mut stores: Vec<String> = self.0.lock().unwrap().keys().cloned().collect();
        stores.retain(|s| s != EMBEDDING);
        stores.sort();
        stores
    }
}

/// Which of the two commands the installed CPersona has. Neither while none is set up.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
pub struct Verbs {
    pub hold: bool,
    pub start: bool,
}

impl Verbs {
    /// Read from the line `cpersona service` answers a word it does not know with, which
    /// names the ones it does.
    fn named_in(answer: &str) -> Verbs {
        let usage = answer
            .lines()
            .find_map(|line| Some(line.split_once("cpersona service ")?.1))
            .unwrap_or_default();
        let names = |verb: Verb| {
            usage
                .split(|c: char| !c.is_ascii_alphabetic())
                .any(|word| word == verb.word())
        };
        Verbs {
            hold: names(Verb::Hold),
            start: names(Verb::Start),
        }
    }
}

/// What the launcher was found to have, and which launcher that was: a setup that changes
/// CPersona writes it anew.
#[derive(Default)]
pub struct Asked(Mutex<Option<((SystemTime, u64), Verbs)>>);

impl Asked {
    /// The verbs of `launcher`, asked with `ask` the first time it is seen.
    fn verbs(&self, launcher: &Path, ask: impl FnOnce() -> io::Result<Output>) -> Verbs {
        let Ok(seen) = fs::metadata(launcher).and_then(|m| Ok((m.modified()?, m.len()))) else {
            return Verbs::default();
        };
        let mut said = self.0.lock().unwrap();
        if let Some((of, verbs)) = *said
            && of == seen
        {
            return verbs;
        }
        let Ok(out) = ask() else {
            return Verbs::default();
        };
        let verbs = Verbs::named_in(&format!(
            "{}\n{}",
            out.stderr,
            String::from_utf8_lossy(&out.stdout)
        ));
        *said = Some((seen, verbs));
        verbs
    }
}

/// Which commands the CPersona this app set up has. Takes up to a second the first time.
pub fn verbs(app: &AppHandle) -> Verbs {
    provision::launcher(app).map_or_else(
        |_| Verbs::default(),
        |launcher| {
            app.state::<Asked>().verbs(&launcher, || {
                provision::run_cpersona(&launcher, &["service", "--help"], USAGE_LIMIT)
            })
        },
    )
}

fn done_or_failed(done: bool) -> Result<(), Stage> {
    if done { Ok(()) } else { Err(Stage::Failed) }
}

/// Pause every service recorded for `store`: one, unless an earlier version runs another.
fn pause(home: &Path, store: &str) -> Result<(), Stage> {
    let dir = service::service_dir(home);
    let mut services = service::records(&dir);
    services.retain(|r| r.store().is_some_and(|s| processes::same_file(s, store)));
    done_or_failed(service::stop(&dir, &services, service::STOP_WAIT))
}

/// Have the CPersona at `launcher` hold or start `store`'s service.
fn command(launcher: &Path, verb: Verb, store: &str) -> Result<(), Stage> {
    let ran = provision::run_cpersona(launcher, &["service", verb.word(), store], COMMAND_LIMIT);
    // What it says is not shown: it can carry the last lines of the service's log.
    done_or_failed(ran.is_ok_and(|out| out.success))
}

/// Whether a service's `state` says that it is having vectors made: a repair, or the fill
/// of records without one. A CPersona that does not say so has neither.
fn makes_vectors(state: &serde_json::Value) -> bool {
    let of = |field: &str| state.pointer(field);
    of("/vectors/repair_busy").and_then(|v| v.as_bool()) == Some(true)
        || of("/vectors/backfill/state").and_then(|v| v.as_str()) == Some("running")
}

/// Pause the embedding server, unless a store's service is having vectors made with it, or
/// runs and does not say whether it is: to say so it reads every vector, which it can refuse
/// or be late with just when it has much to do. The services are asked only now: the question
/// carries the token and counts as use.
fn pause_embedding(home: &Path) -> Result<(), Stage> {
    for service in service::records(&service::service_dir(home)) {
        match service::get(&service, "state", &[]) {
            Ok(state) if makes_vectors(&state) => return Err(Stage::Busy),
            Ok(_) => {}
            Err(_) if service::answers(&service) => return Err(Stage::Failed),
            // A record whose service has ended.
            Err(_) => {}
        }
    }
    let dir = processes::embedding_dir(home);
    done_or_failed(service::stop(
        &dir,
        &service::records(&dir),
        service::STOP_WAIT,
    ))
}

/// Do `verb` to `target`, a store's service or the embedding server, and return once it is
/// done or has failed. What came of it is told by the next look (`processes::look`).
pub fn act(app: &AppHandle, verb: Verb, target: &str) {
    let told = || tray::look_again(app);
    app.state::<Acts>().run(target, verb, told, || {
        let home = app.path().home_dir().map_err(|_| Stage::Failed)?;
        match verb {
            Verb::Pause if target == EMBEDDING => pause_embedding(&home),
            Verb::Pause => pause(&home, target),
            Verb::Hold | Verb::Start => {
                let launcher = provision::launcher(app).map_err(|_| Stage::Failed)?;
                command(&launcher, verb, target)
            }
        }
    });
}

/// Which commands the CPersona this app set up has.
#[tauri::command]
pub async fn service_verbs(app: AppHandle) -> Result<Verbs, String> {
    tauri::async_runtime::spawn_blocking(move || verbs(&app))
        .await
        .map_err(|e| e.to_string())
}

/// Pause, hold or start the service of `store`, a listed store's path.
#[tauri::command]
pub async fn service_act(app: AppHandle, verb: Verb, store: String) -> Result<(), String> {
    if !Path::new(&store).is_absolute() {
        return Err("not a store's path".into());
    }
    tauri::async_runtime::spawn_blocking(move || act(&app, verb, &store))
        .await
        .map_err(|e| e.to_string())
}

/// Pause the embedding server.
#[tauri::command]
pub async fn embedding_pause(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || act(&app, Verb::Pause, EMBEDDING))
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;
    use std::path::PathBuf;
    use std::sync::mpsc;

    use super::*;
    use crate::service::standin::{Standin, Stops};

    const DOING: Stage = Stage::Doing;
    const FAILED: Stage = Stage::Failed;

    fn act(verb: Verb, stage: Stage) -> Option<Act> {
        Some(Act { verb, stage })
    }

    /// What is shown while the service is not in the state asked for.
    fn unreached(acts: &Acts, target: &str) -> Option<Act> {
        acts.of(target, |_| false)
    }

    #[test]
    fn an_act_is_shown_while_it_runs_and_nothing_is_once_it_is_done() {
        let acts = Acts::default();
        let told = Cell::new(0);
        assert_eq!(unreached(&acts, "/a.db"), None);
        acts.run(
            "/a.db",
            Verb::Start,
            || told.set(told.get() + 1),
            || {
                assert_eq!(told.get(), 1, "told as it begins");
                assert_eq!(unreached(&acts, "/a.db"), act(Verb::Start, DOING));
                // Also when the service runs already: the act is not over.
                assert_eq!(acts.of("/a.db", |_| true), act(Verb::Start, DOING));
                assert_eq!(unreached(&acts, "/b.db"), None);
                Ok(())
            },
        );
        assert_eq!(told.get(), 2, "told once it is over");
        assert_eq!(unreached(&acts, "/a.db"), None);
    }

    #[test]
    fn a_failure_is_shown_until_the_service_is_in_that_state_and_then_never_again() {
        let acts = Acts::default();
        acts.run("/a.db", Verb::Start, || {}, || Err(FAILED));
        assert_eq!(unreached(&acts, "/a.db"), act(Verb::Start, FAILED));
        // An AI app started the service since, and it stopped again by itself.
        assert_eq!(acts.of("/a.db", |verb| verb == Verb::Start), None);
        assert_eq!(unreached(&acts, "/a.db"), None);
    }

    #[test]
    fn another_act_takes_the_place_of_one_that_failed() {
        let acts = Acts::default();
        acts.run("/a.db", Verb::Hold, || {}, || Err(FAILED));
        acts.run("/a.db", Verb::Pause, || {}, || Ok(()));
        assert_eq!(unreached(&acts, "/a.db"), None);
    }

    #[test]
    fn one_act_at_a_time_runs_on_a_service_and_others_are_free() {
        let acts = Acts::default();
        std::thread::scope(|scope| {
            let (go_on, wait) = mpsc::channel::<()>();
            let (begun, began) = mpsc::channel();
            let acts = &acts;
            let first = scope.spawn(move || {
                acts.run(
                    "/a.db",
                    Verb::Hold,
                    || {},
                    || {
                        begun.send(()).unwrap();
                        wait.recv().unwrap();
                        Err(FAILED)
                    },
                );
            });
            began.recv().unwrap();
            acts.run(
                "/a.db",
                Verb::Start,
                || panic!("told of an act that did not run"),
                || panic!("a second act ran beside the first"),
            );
            assert_eq!(unreached(acts, "/a.db"), act(Verb::Hold, DOING));
            let ran = Cell::new(false);
            acts.run(
                "/b.db",
                Verb::Start,
                || {},
                || {
                    ran.set(true);
                    Ok(())
                },
            );
            assert!(ran.get());
            go_on.send(()).unwrap();
            first.join().unwrap();
        });
        assert_eq!(unreached(&acts, "/a.db"), act(Verb::Hold, FAILED));
    }

    #[test]
    fn a_store_acted_on_stays_listed_and_the_embedding_server_is_none() {
        let acts = Acts::default();
        for target in ["/b.db", EMBEDDING, "/a.db"] {
            acts.run(target, Verb::Pause, || {}, || Ok(()));
        }
        assert_eq!(acts.stores(), ["/a.db", "/b.db"]);
    }

    #[test]
    fn the_commands_are_read_from_the_line_that_names_them() {
        let both = "usage: cpersona service [list | stop [STORE | KEY] | hold [STORE | KEY] | start [STORE | KEY]]";
        let neither = "usage: cpersona service [list | stop [KEY]]";
        let verbs = |hold, start| Verbs { hold, start };
        assert_eq!(Verbs::named_in(both), verbs(true, true));
        assert_eq!(
            Verbs::named_in(&format!("a warning first\n{both}\n")),
            verbs(true, true)
        );
        assert_eq!(Verbs::named_in(neither), verbs(false, false));
        // A program that does not start can say anything.
        assert_eq!(
            Verbs::named_in("could not start\nplease hold on\n"),
            verbs(false, false)
        );
        assert_eq!(Verbs::named_in(""), verbs(false, false));
    }

    /// A folder of a test's own, removed when it ends.
    struct Folder(PathBuf);

    impl Folder {
        fn new(name: &str) -> Folder {
            let dir =
                std::env::temp_dir().join(format!("cpp-controls-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            Folder(dir)
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_launcher_is_asked_once_and_again_when_a_setup_wrote_another() {
        let folder = Folder::new("asked");
        let launcher = folder.0.join("cpersona");
        let asked = Asked::default();
        let answers = |usage: &str| {
            Ok(Output {
                stderr: format!("usage: cpersona service [{usage}]"),
                ..Output::default()
            })
        };
        let unasked = || panic!("asked");
        assert_eq!(asked.verbs(&launcher, unasked), Verbs::default());
        fs::write(&launcher, "one").unwrap();
        // One that cannot be run now is asked again.
        let cannot = || Err(io::Error::other("no"));
        assert_eq!(asked.verbs(&launcher, cannot), Verbs::default());
        let old = asked.verbs(&launcher, || answers("list | stop"));
        assert_eq!(old, Verbs::default());
        assert_eq!(asked.verbs(&launcher, unasked), old);
        fs::write(&launcher, "another").unwrap();
        let new = asked.verbs(&launcher, || answers("list | stop | hold | start"));
        assert_eq!((new.hold, new.start), (true, true));
        assert_eq!(asked.verbs(&launcher, unasked), new);
    }

    /// Where a test's commands and services meet: a stand-in for the launcher that notes
    /// how it was run and exits with `code`.
    #[cfg(unix)]
    fn launcher(folder: &Folder, code: i32) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let path = folder.0.join("cpersona");
        let noted = folder.0.join("ran");
        let script = format!(
            "#!/bin/sh\nfor word in \"$@\"; do printf '%s\\n' \"$word\" >> '{}'; done\necho no >&2\nexit {code}\n",
            noted.display()
        );
        fs::write(&path, script).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    #[cfg(unix)]
    #[test]
    fn holding_and_starting_run_cpersonas_own_commands_and_fail_when_they_do() {
        for (code, verb, word) in [
            (0, Verb::Hold, "hold"),
            (0, Verb::Start, "start"),
            (1, Verb::Hold, "hold"),
            (2, Verb::Start, "start"),
        ] {
            let folder = Folder::new(&format!("command-{word}-{code}"));
            let done = command(&launcher(&folder, code), verb, "/a folder/m's.db");
            assert_eq!(done, if code == 0 { Ok(()) } else { Err(FAILED) });
            assert_eq!(
                fs::read_to_string(folder.0.join("ran")).unwrap(),
                format!("service\n{word}\n/a folder/m's.db\n")
            );
        }
    }

    #[test]
    fn a_command_that_cannot_be_run_has_failed() {
        let folder = Folder::new("no-launcher");
        let gone = folder.0.join("cpersona");
        assert_eq!(command(&gone, Verb::Hold, "/a.db"), Err(FAILED));
    }

    #[test]
    fn a_pause_asks_every_service_of_the_store_to_stop_and_no_other() {
        let home = Folder::new("pause");
        let dir = service::service_dir(&home.0);
        let tidy = Stops::After(Duration::ZERO);
        // An earlier version's service can run beside, under a record of its own.
        let services =
            ["/a.db", "/a.db", "/b.db"].map(|store| Standin::new(&dir, store, "{}", tidy));
        assert_eq!(pause(&home.0, "/a.db"), Ok(()));
        let stop = "POST /api/v1/stop HTTP/1.1";
        assert_eq!(services[0].asked(), [stop]);
        assert_eq!(services[1].asked(), [stop]);
        assert!(services[2].asked().is_empty());
        assert!(service::answers(&services[2].record));
        // One that runs no more is as the pause wants it.
        assert_eq!(pause(&home.0, "/a.db"), Ok(()));
    }

    #[test]
    fn a_service_that_goes_on_was_not_paused() {
        let home = Folder::new("pause-refused");
        let dir = service::service_dir(&home.0);
        let _service = Standin::new(&dir, "/a.db", "{}", Stops::Never);
        assert_eq!(pause(&home.0, "/a.db"), Err(FAILED));
    }

    #[test]
    fn the_embedding_server_is_paused_unless_a_service_has_vectors_made() {
        const BUSY: &str = r#"{"vectors":{"repair_busy":false,"backfill":{"state":"running"}}}"#;
        const IDLE: &str = r#"{"memories":{"total":3}}"#;
        // One with too much to do to say what it does.
        const LATE: &str = r#"{"error":"The store is being read; ask again."}"#;
        for (name, says, paused) in [
            ("busy", BUSY, Err(Stage::Busy)),
            ("late", LATE, Err(FAILED)),
            ("idle", IDLE, Ok(())),
        ] {
            let home = Folder::new(&format!("embedding-{name}"));
            let dir = service::service_dir(&home.0);
            let tidy = Stops::After(Duration::ZERO);
            // A service that ended and left its record says nothing, and makes none.
            drop(Standin::new(&dir, "/gone.db", BUSY, Stops::Untidily));
            let other = Standin::new(&dir, "/a.db", IDLE, tidy);
            let service = Standin::new(&dir, "/b.db", says, tidy);
            let server = Standin::new(&processes::embedding_dir(&home.0), "", "{}", tidy);
            assert_eq!(pause_embedding(&home.0), paused, "{name}");
            assert_eq!(service::answers(&server.record), paused.is_err(), "{name}");
            // The services are asked, and go on.
            assert_eq!(service.asked(), ["GET /api/v1/state HTTP/1.1"], "{name}");
            assert!(service::answers(&service.record) && service::answers(&other.record));
        }
    }

    #[test]
    fn a_repair_or_a_fill_that_runs_is_told_from_what_the_service_says() {
        for (state, runs) in [
            (r#"{"vectors":{"repair_busy":true}}"#, true),
            (r#"{"vectors":{"backfill":{"state":"running"}}}"#, true),
            (
                r#"{"vectors":{"repair_busy":false,"backfill":{"state":"idle"}}}"#,
                false,
            ),
            (
                r#"{"vectors":{"backfill":{"state":"paused_backend"}}}"#,
                false,
            ),
            // One that does not know the two yet.
            (r#"{"memories":{"total":3}}"#, false),
        ] {
            let said = serde_json::from_str(state).unwrap();
            assert_eq!(makes_vectors(&said), runs, "{state}");
        }
    }
}

#[cfg(test)]
mod live {
    use std::path::PathBuf;

    use crate::processes::State;

    use super::*;

    /// Pauses, holds and starts a real service through a CPersona given by hand, one that
    /// has `hold` and `start`, in a home folder of the test's own. HOME names that folder,
    /// so cargo, which needs the user's, builds the test and does not run it:
    /// `cargo test --lib --no-run`, then
    /// `HOME=<a new folder> CPP_LIVE_CPERSONA=<cpersona> <the test program> --ignored controls::live`.
    #[test]
    #[ignore = "needs a CPersona that can hold a service, and a home folder of its own"]
    fn live_controls() {
        let home = PathBuf::from(std::env::var_os("HOME").unwrap());
        let launcher = PathBuf::from(std::env::var_os("CPP_LIVE_CPERSONA").unwrap());
        assert_eq!(fs::read_dir(&home).unwrap().count(), 0, "a new folder");
        let store = home.join("m m.db").to_string_lossy().into_owned();

        // As an AI app's settings would first open the store, with a setting of its own.
        let started = std::process::Command::new(&launcher)
            .args(["service", "start", &store])
            .env("CPERSONA_DB_PATH", &store)
            .env("CPERSONA_SERVICE_IDLE_MINUTES", "7")
            .env("CPERSONA_UPDATE_CHECK", "false")
            .status()
            .unwrap();
        assert!(started.success());

        let acts = Acts::default();
        let now = || {
            let mut stores = processes::look(&home, &acts, |_| vec![store.clone()]);
            assert_eq!(stores.len(), 1);
            stores.remove(0)
        };
        let idle_minutes = || {
            let records = service::records(&service::service_dir(&home));
            service::get(&records[0], "instance", &[]).unwrap()["idle_minutes"].clone()
        };
        assert_eq!(now().state(), State::Running);
        assert!(now().startable && now().holdable);

        assert_eq!(pause(&home, &store), Ok(()));
        assert_eq!(now().state(), State::Paused);
        assert_eq!(command(&launcher, Verb::Start, &store), Ok(()));
        assert_eq!(now().state(), State::Running);
        assert_eq!(idle_minutes(), 7, "with the settings of its store");

        assert_eq!(command(&launcher, Verb::Hold, &store), Ok(()));
        assert_eq!(now().state(), State::Held);
        assert_eq!(command(&launcher, Verb::Start, &store), Ok(()));
        assert_eq!(now().state(), State::Running);
        assert!(!now().held);
        assert_eq!(idle_minutes(), 7);

        assert_eq!(pause(&home, &store), Ok(()));
        assert_eq!(now().state(), State::Paused);
    }
}
