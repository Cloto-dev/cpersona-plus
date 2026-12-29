//! The process screen's list: the stores whose CPersona service runs now, the stores
//! an AI app's MCP settings have CPersona open, and the stores the user keeps stopped,
//! each with the state of its service; and the one embedding server the user's stores
//! share.
//!
//! The services folder holds a record for each service that runs, which a service
//! removes when it ends; a record can also be left behind by a service that did not
//! end cleanly. A store counts as running only when its record's service answers the
//! proof, or takes the question and is late with its answer, as a busy one is. The
//! question carries no token and is not use: looking does not keep an idle service from
//! stopping. A store an AI app's settings name is listed whether or not its service runs,
//! as the app starts the service when it next uses memory, and even before its file
//! exists, as the app creates it on first use.
//!
//! A store kept stopped has a hold beside the records (`<key>.hold`), written by
//! `cpersona service hold` and removed by `cpersona service start`. Its service has no
//! record any more, so without the hold a store no settings name could not be started
//! again. A store the user stopped or started from this app stays listed while the app
//! runs, for the same reason. The embedding server has the same hold in its own folder
//! (`service.hold`), written and removed by `cpersona embedding hold` and `start`.
//!
//! Nothing else is listed. A record left behind only tells when a listed store's
//! service last started. CPersona's list of stores (`stores.json`) notes every store
//! a server ever opened, test stores and stores no AI app uses among them, the most
//! recently used first; it only tells when a listed store was last used.
//!
//! `stores.json` also holds each store's settings, API keys among them. They are read
//! only to be compared with an AI app's ([`Settings`]); of what is read here only paths,
//! times and versions leave this process, and no record's token.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::Manager;

use crate::connections::{self, Named};
use crate::controls::{self, Act, Acts, EMBEDDING, Stage, Verb, Verbs};
use crate::service::{self, Life, Record, Settings};
use crate::{memory, provision};

/// The state of a store's service, by the words the process screen and the menu bar menu
/// have for it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum State {
    Running,
    /// None runs yet, and the app is starting one.
    Starting,
    /// None runs, and none starts until the user starts it.
    Held,
    /// None runs, and one starts again when an AI app uses memory.
    Paused,
    /// None runs, and the AI apps that use the store have none started.
    Unstarted,
}

/// A store as the process screen lists it.
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Store {
    /// The database file, as the first AI app's settings that name it spell it,
    /// else as its running service does. It does not change when the service starts
    /// or stops.
    pub path: String,
    /// The user chose it in the setup: it is the one the memory screens show.
    pub chosen: bool,
    /// Only AI apps whose CPersona has no local service are known to use it, so none of them
    /// has one started.
    pub old: bool,
    /// The CPersona version its service runs; known only while it runs.
    pub version: Option<String>,
    /// That is older than the newest CPersona the app has, so what this one's screens ask for
    /// may not be there.
    pub behind: bool,
    pub running: bool,
    /// When its service started (seconds since 1970), from its record.
    pub started_at: Option<f64>,
    /// The process of its service, known only while that answers its proof. It stays here.
    #[serde(skip)]
    pub pid: Option<u32>,
    /// The memory that takes, in bytes. Only the screen's own look has it asked.
    pub memory: Option<u64>,
    /// When a server last opened it, from the list of stores.
    pub last_used: Option<String>,
    /// Whether the user keeps its service stopped.
    pub held: bool,
    /// Whether `cpersona service hold` would take it: it refuses a store that is not
    /// there, as a mistyped path.
    pub holdable: bool,
    /// Whether `cpersona service start` has something to do: it starts a service only
    /// with the settings noted for its store, and lifts a hold without them too.
    pub startable: bool,
    /// What the app is doing to its service, or could not do.
    pub act: Option<Act>,
}

impl Store {
    /// A service that answers runs, whatever else is said of its store: one an AI app of
    /// an older CPersona starts does not know the hold.
    pub fn state(&self) -> State {
        let starting = Act {
            verb: Verb::Start,
            stage: Stage::Doing,
        };
        if self.running {
            State::Running
        } else if self.act == Some(starting) {
            State::Starting
        } else if self.held {
            State::Held
        } else if self.old {
            State::Unstarted
        } else {
            State::Paused
        }
    }

    /// Whether the service is now in the state `verb` asks for. A start also puts a newer
    /// CPersona's service in the place of an older one's.
    fn reached(&self, verb: Verb) -> bool {
        reached(verb, self.running, self.held) && !(verb == Verb::Start && self.behind)
    }
}

/// Whether a service, a store's or the embedding server, is in the state `verb` asks for. One
/// that runs while it is held was not started: the clients of a CPersona that knows the hold
/// do without it until a start lifts the hold.
fn reached(verb: Verb, running: bool, held: bool) -> bool {
    match verb {
        Verb::Pause => !running,
        Verb::Hold => held && !running,
        Verb::Start => running && !held,
    }
}

/// The embedding server, one for the user whatever the store.
#[derive(Debug, Serialize, PartialEq)]
pub struct Embedding {
    pub running: bool,
    /// The version it runs; known only while it runs.
    pub version: Option<String>,
    /// The memory it takes, in bytes; known only while it answers its proof.
    pub memory: Option<u64>,
    /// Whether the user keeps it stopped.
    pub held: bool,
    /// Whether the CPersona the app set up has the commands that hold it and start it.
    pub holdable: bool,
    pub startable: bool,
    pub act: Option<Act>,
}

/// What the process screen is given: the stores, the home folder their paths are
/// shortened against, the embedding server if there is one, and what the CPersona the app
/// set up can do to a store's service.
#[derive(Debug, Serialize)]
pub struct Stores {
    pub home: String,
    pub stores: Vec<Store>,
    pub embedding: Option<Embedding>,
    pub verbs: Verbs,
}

/// The folder the embedding server records itself in, for every store of the user.
pub fn embedding_dir(home: &Path) -> PathBuf {
    home.join(".cembedding")
}

/// CPersona's list of stores: its own setting, else its default.
pub fn stores_path(home: &Path) -> PathBuf {
    match std::env::var_os("CPERSONA_DASHBOARD_STORES_PATH") {
        Some(file) if !file.is_empty() => {
            let file = PathBuf::from(file);
            match file.strip_prefix("~") {
                Ok(rest) => home.join(rest),
                Err(_) => file,
            }
        }
        _ => home.join(".cpersona").join("stores.json"),
    }
}

/// A store the list of stores notes: its path, when it was last used, and whether the
/// settings its service last ran with are noted.
#[derive(Debug, Clone, PartialEq)]
pub struct Noted {
    pub path: String,
    pub last_used: Option<String>,
    /// The settings its last service ran with; None when no service noted them.
    pub settings: Option<Settings>,
}

/// The stores `file` notes, in its order. A list that cannot be read is no list: the
/// stores are still listed, without the time they were last used.
pub fn noted(file: &Path) -> Vec<Noted> {
    let Ok(bytes) = fs::read(file) else {
        return Vec::new();
    };
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
        return Vec::new();
    };
    let Some(rows) = value.get("stores").and_then(|s| s.as_array()) else {
        return Vec::new();
    };
    rows.iter()
        .filter_map(|row| {
            Some(Noted {
                path: row.get("path")?.as_str()?.to_string(),
                last_used: row
                    .get("last_used")
                    .and_then(|t| t.as_str())
                    .map(str::to_string),
                settings: Settings::given(row.get("settings")),
            })
        })
        .collect()
}

/// The stores the user keeps stopped: the ones the holds in `dir`, the services folder,
/// name. A hold is written whole and swapped in, so one that names no store was damaged;
/// its store then reads as one that starts again by itself until it is held anew.
pub fn held(dir: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut stores: Vec<String> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "hold"))
        .filter_map(|p| fs::read(p).ok())
        .filter_map(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
        .filter_map(|hold| Some(hold.get("store")?.as_str()?.to_string()))
        .collect();
    // The folder lists them in no order, and the screen keeps the stores' own.
    stores.sort();
    stores
}

/// Whether two paths name one file: spelled alike, or the same file reached another
/// way (a link, another case where the system ignores case), as CPersona matches them.
pub fn same_file(a: &str, b: &str) -> bool {
    if a == b {
        return true;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        match (fs::metadata(a), fs::metadata(b)) {
            (Ok(x), Ok(y)) => x.dev() == y.dev() && x.ino() == y.ino(),
            _ => false,
        }
    }
    #[cfg(not(unix))]
    {
        match (fs::canonicalize(a), fs::canonicalize(b)) {
            (Ok(x), Ok(y)) => x == y,
            // A store is named before its file is there, and its first use makes it.
            _ => plain_on_windows(a) == plain_on_windows(b),
        }
    }
}

/// A path of Windows in one spelling, for comparing: it takes either slash and any case,
/// and has a longer form that begins with `\\?\`.
#[cfg(any(windows, test))]
fn plain_on_windows(path: &str) -> String {
    let path = path.replace('/', "\\").to_lowercase();
    let whole = match path.strip_prefix(r"\\?\") {
        Some(rest) => match rest.strip_prefix(r"unc\") {
            Some(share) => format!(r"\\{share}"),
            None => rest.to_owned(),
        },
        None => path,
    };
    // What two slashes in a row or a `.` say, but for the two a network share begins with.
    let (start, rest) = whole.split_at(if whole.starts_with(r"\\") { 2 } else { 0 });
    let parts = rest.split('\\').filter(|part| !["", "."].contains(part));
    start.to_owned() + &parts.collect::<Vec<_>>().join("\\")
}

/// `path` with the home folder written as ~, as the screens show paths. It is put together
/// anew from its parts: Windows takes either slash, and a path there can have both.
pub fn short_path(path: &Path, home: &Path) -> String {
    let shown: PathBuf = match path.strip_prefix(home) {
        Ok(rest) => Path::new("~")
            .components()
            .chain(rest.components())
            .collect(),
        Err(_) => path.components().collect(),
    };
    shown.to_string_lossy().into_owned()
}

/// Whether `text`, a line for a shell, has the path `path` in it as the system spells paths.
pub fn has_path(text: &str, path: &str) -> bool {
    #[cfg(windows)]
    {
        let plain = |text: &str| text.replace('/', "\\").to_lowercase();
        plain(text).contains(&plain(path))
    }
    #[cfg(not(windows))]
    {
        text.contains(path)
    }
}

/// The listed store that `path` names, if any: one file reached by two spellings (a
/// link, or another case where the system ignores case) is one store.
fn listed(stores: &[Store], path: &str) -> Option<usize> {
    stores.iter().position(|s| same_file(&s.path, path))
}

/// What `alive` says of each of `records`' services, in their order. It is asked once
/// per record, all at once, as a service that does not answer takes seconds to give
/// up on.
fn ask<T: Default + Send>(records: &[Record], alive: impl Fn(&Record) -> T + Sync) -> Vec<T> {
    std::thread::scope(|scope| {
        let asks: Vec<_> = records.iter().map(|r| scope.spawn(|| alive(r))).collect();
        asks.into_iter()
            .map(|ask| ask.join().unwrap_or_default())
            .collect()
    })
}

/// Whether each of `records`' services runs now, in their order, told by its proof alone:
/// asking is not use, however often it is done.
pub fn running(records: &[Record]) -> Vec<bool> {
    ask(records, service::answers)
}

/// The stores to list: those whose record's service runs (`running`),
/// those `configured` names (the stores the AI apps' settings have CPersona open), and
/// those `held` names (the stores kept stopped), each once under the first spelling seen,
/// the settings' before the records' and the holds'. `noted` only gives each listed store
/// its last use and whether its settings are known.
pub fn gather(
    records: &[Record],
    running: &[bool],
    noted: &[Noted],
    configured: &[String],
    held: &[String],
) -> Vec<Store> {
    let unlisted = |path: &str| Store {
        path: path.to_string(),
        chosen: false,
        old: false,
        version: None,
        behind: false,
        running: false,
        started_at: None,
        pid: None,
        memory: None,
        last_used: None,
        held: false,
        holdable: false,
        startable: false,
        act: None,
    };
    let mut stores: Vec<Store> = Vec::new();
    // The settings' spellings come first, so a store an AI app names keeps its path
    // whether its service runs or not: a record holds the path made absolute and
    // normal, which can be spelled another way, and the screen keeps a store chosen
    // by its path.
    for path in configured {
        if listed(&stores, path).is_none() {
            stores.push(unlisted(path));
        }
    }
    for (record, _) in records.iter().zip(running).filter(|(_, runs)| **runs) {
        let Some(path) = record.store() else {
            continue;
        };
        let i = listed(&stores, path).unwrap_or_else(|| {
            stores.push(unlisted(path));
            stores.len() - 1
        });
        let store = &mut stores[i];
        // Of two services for one store, the last started tells its state.
        if store.started_at.is_none_or(|t| record.started_at > t) {
            store.running = true;
            store.version = record.version().map(str::to_string);
            store.started_at = Some(record.started_at);
        }
    }
    for path in held {
        let i = listed(&stores, path).unwrap_or_else(|| {
            stores.push(unlisted(path));
            stores.len() - 1
        });
        stores[i].held = true;
    }
    for (record, _) in records.iter().zip(running).filter(|(_, runs)| !**runs) {
        // A record left by a service that did not end cleanly lists no store of its
        // own. For a listed store whose service does not run, it tells when the
        // service last started, which gives a store not used since a place in the
        // order.
        let Some(i) = record.store().and_then(|path| listed(&stores, path)) else {
            continue;
        };
        let store = &mut stores[i];
        if !store.running && store.started_at.is_none_or(|t| record.started_at > t) {
            store.started_at = Some(record.started_at);
        }
    }
    for store in &mut stores {
        // CPersona folds its rows by spelling only, so one file can be noted twice
        // (through a link, or in another case where the system ignores case). The
        // first row is the most recently used.
        let mut rows = noted
            .iter()
            .filter(|n| same_file(&store.path, &n.path))
            .peekable();
        store.last_used = rows.peek().and_then(|n| n.last_used.clone());
        store.startable = store.held || rows.any(|n| n.settings.is_some());
        store.holdable = store.running || store.held || Path::new(&store.path).is_file();
    }
    stores
}

/// Whether a service runs that the screens would show: of the store the user `chose` if there
/// is one, else any.
fn one_runs(records: &[Record], running: &[bool], chose: Option<&str>) -> bool {
    let mut runs = records.iter().zip(running).filter(|(_, runs)| **runs);
    runs.any(|(record, _)| chose.is_none_or(|store| record.serves(store)))
}

/// The stores as they are now, with what the app does to their services (`acts`).
/// `configured` gives the stores the AI apps' settings name, told whether [`one_runs`]. The
/// store the user `chose` is listed too: no AI app's settings have to name it, and its
/// service could else not be started again from here. `newest` is the version of the newest
/// CPersona the app has.
pub fn look(
    home: &Path,
    acts: &Acts,
    newest: &str,
    chose: Option<&str>,
    configured: impl FnOnce(bool) -> Vec<Named>,
) -> Vec<Store> {
    let dir = service::service_dir(home);
    let records = service::records(&dir);
    let lives = ask(&records, service::life);
    let running: Vec<bool> = lives.iter().map(|life| life.runs()).collect();
    let configured = configured(one_runs(&records, &running, chose));
    let mut named: Vec<_> = configured.iter().map(|n| n.path.clone()).collect();
    named.extend(chose.map(str::to_owned));
    named.extend(acts.stores());
    let mut stores = gather(
        &records,
        &running,
        &noted(&stores_path(home)),
        &named,
        &held(&dir),
    );
    if let Some(i) = chose.and_then(|path| listed(&stores, path)) {
        stores[i].chosen = true;
    }
    let pid_of = |store: &Store| {
        // Where two run for the store, that of the one its state is told by.
        let mut proven = records
            .iter()
            .zip(&lives)
            .filter(|(_, life)| **life == Life::Proven);
        let (record, _) = proven
            .find(|(r, _)| Some(r.started_at) == store.started_at && r.serves(&store.path))?;
        record.pid()
    };
    for store in &mut stores {
        store.pid = pid_of(store);
        let mut by = configured
            .iter()
            .filter(|n| same_file(&n.path, &store.path));
        let version = store.version.as_deref();
        store.behind = version.is_some_and(|version| provision::older(version, newest));
        store.old = by.next().is_some_and(|first| first.old) && by.all(|n| n.old);
        store.act = acts.of(&store.path, |verb| store.reached(verb));
    }
    stores
}

/// The embedding server as it is now, told like a service by its record and its proof,
/// which it does not count as use either. `can` is what the CPersona the app set up can do to
/// it. None until one has run for this user, which leaves the file it held then
/// (`service.alive`), or the user keeps it stopped: one that never ran is not paused, as
/// nothing here is known to start it.
fn embedding(home: &Path, acts: &Acts, can: Verbs) -> Option<Embedding> {
    let dir = embedding_dir(home);
    // The file alone holds it, whatever is in it, as CPersona has it.
    let held = dir.join("service.hold").symlink_metadata().is_ok();
    let mut asked = service::records(&dir)
        .into_iter()
        .map(|r| (service::life(&r), r));
    let runs = asked.find(|(life, _)| life.runs());
    if runs.is_none() && !held && !dir.join("service.alive").exists() {
        return None;
    }
    let running = runs.is_some();
    let proven = runs.as_ref().filter(|(life, _)| *life == Life::Proven);
    Some(Embedding {
        running,
        memory: proven.and_then(|(_, r)| r.pid()).and_then(memory::of),
        held,
        holdable: can.hold,
        startable: can.start,
        act: acts.of(EMBEDDING, |verb| reached(verb, running, held)),
        version: runs.and_then(|(_, r)| r.version().map(str::to_string)),
    })
}

/// The stores whose service runs, those the AI apps' settings name, those kept stopped and
/// the one the user chose, each with the state of its service now; and the embedding server's.
#[tauri::command]
pub async fn services(app: tauri::AppHandle) -> Result<Stores, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = app.path().home_dir().map_err(|e| e.to_string())?;
        let acts = app.state::<Acts>();
        let chosen = crate::chosen(&app);
        let can = controls::commands(&app);
        // Both ask over the network, and one that does not answer takes seconds.
        let (stores, embedding) = std::thread::scope(|scope| {
            let embedding =
                scope.spawn(|| embedding(&home, &acts, can.embedding.unwrap_or_default()));
            let newest = provision::newest(&app);
            let mut stores = look(&home, &acts, &newest, chosen.as_deref(), |_| {
                connections::named_stores(&connections::Places::of_this_computer(home.clone()))
            });
            for store in &mut stores {
                store.memory = store.pid.and_then(memory::of);
            }
            (stores, embedding.join())
        });
        Ok(Stores {
            home: home.to_string_lossy().into_owned(),
            stores,
            embedding: embedding.map_err(|_| "the embedding server could not be asked")?,
            verbs: can.service,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::service::standin::{Standin, Stops};
    use crate::service::tests::record_of;

    /// A temporary folder of fixture files, removed when the test ends.
    struct Fixture(PathBuf);

    impl Fixture {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("cpp-proc-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(dir.join("services")).unwrap();
            Fixture(dir)
        }

        /// A store's database file, which exists.
        fn store(&self, name: &str) -> String {
            let path = self.0.join(name);
            fs::write(&path, b"").unwrap();
            path.to_string_lossy().into_owned()
        }

        fn missing(&self, name: &str) -> String {
            self.0.join(name).to_string_lossy().into_owned()
        }

        fn record(&self, key: &str, store: &str, port: u16, started_at: f64, version: &str) {
            let body = serde_json::json!({
                "key": key, "store": store, "port": port, "pid": 1, "token": "fixture-token-value",
                "version": version, "started_at": started_at, "proof": 1,
            });
            fs::write(
                self.0.join("services").join(format!("{key}.json")),
                body.to_string(),
            )
            .unwrap();
        }

        fn note(&self, rows: serde_json::Value) {
            fs::write(
                self.0.join("stores.json"),
                serde_json::json!({ "stores": rows }).to_string(),
            )
            .unwrap();
        }

        /// The list, with the services on `live` ports running and the stores in
        /// `configured` named by an AI app's settings.
        fn gather(&self, live: &[u16], configured: &[&str]) -> Vec<Store> {
            let records = service::records(&self.0.join("services"));
            let noted = noted(&self.0.join("stores.json"));
            let configured: Vec<String> = configured.iter().map(|c| c.to_string()).collect();
            let running = ask(&records, |r| live.contains(&r.port));
            let held = held(&self.0.join("services"));
            gather(&records, &running, &noted, &configured, &held)
        }

        /// The hold `cpersona service hold` leaves for `store`.
        fn hold(&self, key: &str, store: &str) {
            let body = serde_json::json!({"key": key, "store": store, "held_at": 5.0});
            fs::write(
                self.0.join("services").join(format!("{key}.hold")),
                body.to_string(),
            )
            .unwrap();
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn brief(stores: &[Store]) -> Vec<(String, bool, Option<&str>)> {
        stores
            .iter()
            .map(|s| {
                let name = Path::new(&s.path).file_name().unwrap();
                (
                    name.to_string_lossy().into_owned(),
                    s.running,
                    s.version.as_deref(),
                )
            })
            .collect()
    }

    #[test]
    fn a_running_store_no_settings_name_is_listed_with_its_version() {
        let f = Fixture::new("running");
        let a = f.store("a.db");
        f.note(serde_json::json!([{"path": a, "last_used": "2026-12-20T10:00:00+00:00"}]));
        f.record("ka", &a, 40001, 10.0, "2.7.0b1");
        assert_eq!(
            f.gather(&[40001], &[]),
            [Store {
                path: a,
                chosen: false,
                old: false,
                version: Some("2.7.0b1".into()),
                behind: false,
                running: true,
                started_at: Some(10.0),
                pid: None,
                memory: None,
                last_used: Some("2026-12-20T10:00:00+00:00".into()),
                held: false,
                holdable: true,
                startable: false,
                act: None,
            }]
        );
    }

    #[test]
    fn a_configured_store_that_does_not_run_is_listed_with_its_last_use() {
        let f = Fixture::new("configured");
        let (a, b) = (f.store("a.db"), f.store("b.db"));
        f.note(serde_json::json!([
            {"path": b, "last_used": "2026-12-20T10:00:00+00:00"},
            {"path": a, "last_used": "2026-12-19T10:00:00+00:00"},
        ]));
        assert_eq!(
            f.gather(&[], &[&a]),
            [Store {
                path: a,
                chosen: false,
                old: false,
                version: None,
                behind: false,
                running: false,
                started_at: None,
                pid: None,
                memory: None,
                last_used: Some("2026-12-19T10:00:00+00:00".into()),
                held: false,
                holdable: true,
                startable: false,
                act: None,
            }]
        );
    }

    #[test]
    fn a_configured_store_whose_file_is_not_there_yet_is_listed() {
        let f = Fixture::new("not-yet");
        let a = f.missing("a.db");
        assert_eq!(brief(&f.gather(&[], &[&a])), [("a.db".into(), false, None)]);
    }

    #[test]
    fn a_store_only_noted_is_not_listed() {
        let f = Fixture::new("noted-only");
        let (a, test) = (f.store("a.db"), f.store("test.db"));
        f.note(serde_json::json!([
            {"path": test, "last_used": "2026-12-20T10:00:00+00:00"},
            {"path": a, "last_used": "2026-12-19T10:00:00+00:00"},
        ]));
        assert_eq!(brief(&f.gather(&[], &[&a])), [("a.db".into(), false, None)]);
        assert!(f.gather(&[], &[]).is_empty());
    }

    #[test]
    fn a_record_whose_service_is_gone_lists_no_store_of_its_own() {
        let f = Fixture::new("leftover");
        let (a, b) = (f.store("a.db"), f.store("b.db"));
        f.record("ka", &a, 40002, 10.0, "2.7.0b1");
        assert!(f.gather(&[], &[]).is_empty());
        // Nor when another store is listed.
        assert_eq!(brief(&f.gather(&[], &[&b])), [("b.db".into(), false, None)]);
    }

    #[test]
    fn a_record_whose_service_is_gone_tells_when_a_configured_store_last_started() {
        let f = Fixture::new("leftover-configured");
        let a = f.store("a.db");
        // Two records left behind: the last started one tells.
        f.record("old", &a, 40003, 10.0, "2.7.0a2");
        f.record("new", &a, 40004, 20.0, "2.7.0b1");
        assert_eq!(
            f.gather(&[], &[&a]),
            [Store {
                path: a,
                chosen: false,
                old: false,
                version: None,
                behind: false,
                running: false,
                started_at: Some(20.0),
                pid: None,
                memory: None,
                last_used: None,
                held: false,
                holdable: true,
                startable: false,
                act: None,
            }]
        );
    }

    #[test]
    fn a_running_store_whose_file_is_gone_is_still_listed() {
        let f = Fixture::new("gone");
        let (left, runs) = (f.missing("left.db"), f.missing("runs.db"));
        f.record("kl", &left, 40005, 10.0, "2.7.0b1");
        f.record("kr", &runs, 40006, 20.0, "2.7.0b1");
        assert_eq!(
            brief(&f.gather(&[40006], &[])),
            [("runs.db".into(), true, Some("2.7.0b1"))]
        );
    }

    #[test]
    fn a_running_store_its_settings_also_name_is_listed_once() {
        let f = Fixture::new("both");
        let (a, b) = (f.store("a.db"), f.missing("b.db"));
        f.record("ka", &a, 40007, 10.0, "2.7.0b1");
        assert_eq!(
            brief(&f.gather(&[40007], &[&b, &a, &b])),
            [
                ("b.db".into(), false, None),
                ("a.db".into(), true, Some("2.7.0b1"))
            ]
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_configured_link_to_a_running_store_is_one_store_under_the_first_spelling() {
        let f = Fixture::new("link");
        let real = f.store("real.db");
        let link = f.missing("link.db");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        f.note(serde_json::json!([{"path": link, "last_used": "2026-12-20T10:00:00+00:00"}]));
        f.record("kr", &real, 40008, 10.0, "2.7.0b1");
        // Listed once, as the settings spell it, running, with the time noted
        // under the link.
        let stores = f.gather(&[40008], &[&link]);
        assert_eq!(brief(&stores), [("link.db".into(), true, Some("2.7.0b1"))]);
        assert_eq!(
            stores[0].last_used.as_deref(),
            Some("2026-12-20T10:00:00+00:00")
        );
        // Two settings that name one file by two spellings: the first one found.
        let stores = f.gather(&[], &[&link, &real]);
        assert_eq!(brief(&stores), [("link.db".into(), false, None)]);
    }

    #[cfg(unix)]
    #[test]
    fn of_two_notes_for_one_file_the_first_tells_its_last_use() {
        let f = Fixture::new("twonotes");
        let real = f.store("real.db");
        let link = f.missing("link.db");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        f.note(serde_json::json!([
            {"path": link, "last_used": "2026-12-20T10:00:00+00:00"},
            {"path": real, "last_used": "2026-12-19T10:00:00+00:00"},
        ]));
        let stores = f.gather(&[], &[&real]);
        assert_eq!(brief(&stores), [("real.db".into(), false, None)]);
        assert_eq!(
            stores[0].last_used.as_deref(),
            Some("2026-12-20T10:00:00+00:00")
        );
    }

    #[test]
    fn two_spellings_that_differ_only_in_case_are_one_store_where_case_is_ignored() {
        let f = Fixture::new("case");
        let upper = f.store("Case.db");
        let lower = f.missing("case.db");
        if !Path::new(&lower).is_file() {
            // This file system tells case apart: the two spellings name two files.
            return;
        }
        f.record("ku", &upper, 40010, 10.0, "2.7.0b1");
        assert_eq!(
            brief(&f.gather(&[40010], &[&lower])),
            [("case.db".into(), true, Some("2.7.0b1"))]
        );
    }

    #[test]
    fn of_two_records_for_one_store_the_running_one_tells_its_state() {
        let f = Fixture::new("two");
        let a = f.store("a.db");
        // A newer record left behind, and the service that runs now.
        f.record("old", &a, 40011, 20.0, "2.7.0a2");
        f.record("new", &a, 40012, 10.0, "2.7.0b1");
        let stores = f.gather(&[40012], &[&a]);
        assert_eq!(brief(&stores), [("a.db".into(), true, Some("2.7.0b1"))]);
        assert_eq!(stores[0].started_at, Some(10.0));
    }

    #[test]
    fn of_two_running_services_for_one_store_the_last_started_tells_its_state() {
        let f = Fixture::new("two-running");
        let a = f.store("a.db");
        f.record("old", &a, 40014, 10.0, "2.7.0a2");
        f.record("new", &a, 40015, 20.0, "2.7.0b1");
        let mut records = service::records(&f.0.join("services"));
        // Whichever order the records come in.
        for _ in 0..2 {
            let stores = gather(&records, &ask(&records, |_| true), &[], &[], &[]);
            assert_eq!(brief(&stores), [("a.db".into(), true, Some("2.7.0b1"))]);
            assert_eq!(stores[0].started_at, Some(20.0));
            records.reverse();
        }
    }

    #[test]
    fn a_configured_store_keeps_its_spelling_whether_its_service_runs_or_not() {
        let f = Fixture::new("spelling");
        let a = f.store("a.db");
        // The settings spell the file another way than its service's record, which
        // holds the path made absolute and normal.
        let configured = f.0.join(".").join("a.db").to_string_lossy().into_owned();
        assert_ne!(configured, a);
        f.record("ka", &a, 40016, 10.0, "2.7.0b1");
        let stopped = f.gather(&[], &[&configured]);
        assert_eq!(stopped.len(), 1);
        assert_eq!(
            (stopped[0].path.as_str(), stopped[0].running),
            (configured.as_str(), false)
        );
        // The screen keeps a store chosen by its path, so the path does not change
        // when the service starts.
        let running = f.gather(&[40016], &[&configured]);
        assert_eq!(running.len(), 1);
        assert_eq!(
            (running[0].path.as_str(), running[0].running),
            (configured.as_str(), true)
        );
    }

    #[test]
    fn neither_a_token_nor_a_noted_setting_reaches_the_screen() {
        let f = Fixture::new("secrets");
        let a = f.store("a.db");
        f.note(serde_json::json!([{
            "path": a, "last_used": "2026-12-20T10:00:00+00:00",
            "settings": {"EMBEDDING_API_KEY": "fixture-api-key-value"},
        }]));
        f.record("ka", &a, 40013, 10.0, "2.7.0b1");
        let shown = serde_json::to_string(&Stores {
            home: "/home/someone".into(),
            stores: f.gather(&[40013], &[&a]),
            embedding: None,
            verbs: Verbs::default(),
        })
        .unwrap();
        for secret in [
            "token",
            "fixture-token-value",
            "settings",
            "fixture-api-key-value",
            "pid",
        ] {
            assert!(!shown.contains(secret), "{secret} in {shown}");
        }
        assert!(shown.contains("\"running\":true"), "{shown}");
    }

    #[test]
    fn the_embedding_server_is_told_by_its_proof_once_one_has_run() {
        let f = Fixture::new("embedding");
        let acts = Acts::default();
        assert_eq!(embedding(&f.0, &acts, Verbs::default()), None);
        let dir = embedding_dir(&f.0);
        // The model alone is no server.
        fs::create_dir_all(dir.join("models")).unwrap();
        assert_eq!(embedding(&f.0, &acts, Verbs::default()), None);

        let shown = |running| {
            Some(Embedding {
                running,
                version: None,
                memory: None,
                held: false,
                holdable: false,
                startable: false,
                act: None,
            })
        };
        let server = Standin::new(&dir, "", "{}", Stops::Untidily);
        assert_eq!(embedding(&f.0, &acts, Verbs::default()), shown(true));
        assert!(server.asked().is_empty(), "asked no more than the proof");
        fs::write(dir.join("service.alive"), "").unwrap();
        assert_eq!(embedding(&f.0, &acts, Verbs::default()), shown(true));
        // One that could not be paused says so while it runs, and no more once it has ended.
        acts.run(EMBEDDING, Verb::Pause, || {}, || Err(Stage::Failed));
        let failed = Some(Act {
            verb: Verb::Pause,
            stage: Stage::Failed,
        });
        assert_eq!(
            embedding(&f.0, &acts, Verbs::default()).unwrap().act,
            failed
        );
        // Ended, its record left behind or not.
        drop(server);
        assert_eq!(embedding(&f.0, &acts, Verbs::default()), shown(false));
        for record in fs::read_dir(&dir).unwrap().flatten() {
            if record.path().extension().is_some_and(|x| x == "json") {
                fs::remove_file(record.path()).unwrap();
            }
        }
        assert_eq!(embedding(&f.0, &acts, Verbs::default()), shown(false));
    }

    /// Has the record of `service` in `dir` name the process `pid`.
    fn runs_as(dir: &Path, service: &Standin, pid: serde_json::Value) {
        let file = dir.join(format!("{}.json", service.record.port));
        let mut record: serde_json::Value =
            serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        // In the order they are begun here.
        record["started_at"] = fs::read_dir(dir).unwrap().count().into();
        record["pid"] = pid;
        fs::write(&file, record.to_string()).unwrap();
    }

    #[test]
    fn the_embedding_server_kept_stopped_is_told_by_its_hold_alone() {
        let f = Fixture::new("embedding-held");
        let acts = Acts::default();
        let dir = embedding_dir(&f.0);
        fs::create_dir_all(&dir).unwrap();
        let hold = dir.join("service.hold");
        let now = |can| embedding(&f.0, &acts, can);
        let both = Verbs {
            hold: true,
            start: true,
        };
        // One that never ran can be held, and is there to be started then. The file counts,
        // whatever is in it.
        for body in ["", r#"{"held_at": 5.0}"#] {
            fs::write(&hold, body).unwrap();
            let held = now(both).unwrap();
            assert!(held.held && !held.running, "{body:?}");
            assert!(held.holdable && held.startable);
        }
        // Each command is offered by itself.
        let half = Verbs {
            hold: true,
            start: false,
        };
        let half = now(half).unwrap();
        assert!(half.holdable && !half.startable);
        // An older client started one all the same: it is neither started nor held yet.
        let server = Standin::new(&dir, "", "{}", Stops::Untidily);
        let left = |verb| {
            acts.run(EMBEDDING, verb, || {}, || Err(Stage::Failed));
            now(both).unwrap().act.is_some()
        };
        assert!(now(both).unwrap().held && now(both).unwrap().running);
        assert_eq!([left(Verb::Hold), left(Verb::Start)], [true, true]);
        fs::remove_file(&hold).unwrap();
        assert!(!now(both).unwrap().held);
        assert_eq!([left(Verb::Hold), left(Verb::Start)], [true, false]);
        fs::write(&hold, "").unwrap();
        drop(server);
        assert_eq!([left(Verb::Hold), left(Verb::Start)], [false, true]);
    }

    #[test]
    fn the_memory_of_a_process_is_told_once_its_service_has_answered_the_proof() {
        let f = Fixture::new("memory");
        let acts = Acts::default();
        let mine = serde_json::json!(std::process::id());
        let pids = |servers: &[(&str, &serde_json::Value, Stops)]| {
            let dir = service::service_dir(&f.0);
            let _ = fs::remove_dir_all(&dir);
            let _services: Vec<_> = servers
                .iter()
                .map(|(store, pid, stops)| {
                    let service = Standin::new(&dir, store, "{}", *stops);
                    runs_as(&dir, &service, (*pid).clone());
                    service
                })
                .collect();
            let stores = look(&f.0, &acts, "", None, |_| Vec::new());
            let told = stores.iter().map(|s| (s.path.clone(), s.running, s.pid));
            let mut told: Vec<_> = told.collect();
            told.sort();
            told
        };
        let me = Some(std::process::id());
        let other = serde_json::json!(7);
        assert_eq!(
            pids(&[
                ("/a.db", &mine, Stops::Never),
                ("/b.db", &other, Stops::Never),
                // Something took its connection and says nothing, so the number is not known
                // to be this service's.
                ("/late.db", &mine, Stops::Silent),
            ]),
            [
                ("/a.db".into(), true, me),
                ("/b.db".into(), true, Some(7)),
                ("/late.db".into(), true, None),
            ]
        );
        // Of two for one store, that of the one the row is about.
        let two = |last| pids(&[("/a.db", &mine, Stops::Never), ("/a.db", &other, last)]);
        assert_eq!(two(Stops::Never), [("/a.db".into(), true, Some(7))]);
        assert_eq!(two(Stops::Silent), [("/a.db".into(), true, None)]);
        for odd in [serde_json::json!("12"), serde_json::json!(-1)] {
            assert_eq!(
                pids(&[("/a.db", &odd, Stops::Never)]),
                [("/a.db".into(), true, None)]
            );
        }

        let dir = embedding_dir(&f.0);
        let memory = |stops| {
            let server = Standin::new(&dir, "", "{}", stops);
            runs_as(&dir, &server, mine.clone());
            let told = embedding(&f.0, &acts, Verbs::default()).unwrap();
            assert!(told.running);
            told.memory
        };
        assert!(memory(Stops::After(std::time::Duration::ZERO)).is_some());
        fs::remove_dir_all(&dir).unwrap();
        assert_eq!(memory(Stops::Silent), None);
    }

    #[test]
    fn a_list_that_is_not_one_lists_nothing() {
        let f = Fixture::new("broken");
        fs::write(f.0.join("stores.json"), b"{\"stores\": [").unwrap();
        assert!(noted(&f.0.join("stores.json")).is_empty());
        f.note(serde_json::json!([{"path": 3}, {"path": "/x.db"}]));
        assert_eq!(
            noted(&f.0.join("stores.json")),
            [Noted {
                path: "/x.db".into(),
                last_used: None,
                settings: None,
            }]
        );
    }

    /// Each store's name, whether it is held, and its state.
    fn states(stores: &[Store]) -> Vec<(String, bool, State)> {
        let name = |s: &Store| {
            let name = Path::new(&s.path).file_name().unwrap();
            name.to_string_lossy().into_owned()
        };
        stores
            .iter()
            .map(|s| (name(s), s.held, s.state()))
            .collect()
    }

    #[test]
    fn a_store_kept_stopped_is_told_from_one_that_starts_again_by_itself() {
        let f = Fixture::new("held");
        let (a, b) = (f.store("a.db"), f.store("b.db"));
        f.hold("ka", &a);
        assert_eq!(
            states(&f.gather(&[], &[&a, &b])),
            [
                ("a.db".into(), true, State::Held),
                ("b.db".into(), false, State::Paused)
            ]
        );
    }

    #[test]
    fn a_store_kept_stopped_stays_listed_when_no_settings_name_it() {
        let f = Fixture::new("held-alone");
        let a = f.store("a.db");
        f.hold("ka", &a);
        assert_eq!(
            states(&f.gather(&[], &[])),
            [("a.db".into(), true, State::Held)]
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_hold_is_found_however_the_settings_spell_its_store() {
        let f = Fixture::new("held-link");
        let real = f.store("real.db");
        let link = f.missing("link.db");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        f.hold("kr", &real);
        assert_eq!(
            states(&f.gather(&[], &[&link])),
            [("link.db".into(), true, State::Held)]
        );
    }

    #[test]
    fn a_service_that_runs_all_the_same_is_said_to_run() {
        // One an AI app of an older CPersona started, which does not know the hold.
        let f = Fixture::new("held-running");
        let a = f.store("a.db");
        f.hold("ka", &a);
        f.record("ka", &a, 40017, 10.0, "2.7.0b1");
        assert_eq!(
            states(&f.gather(&[40017], &[])),
            [("a.db".into(), true, State::Running)]
        );
    }

    #[test]
    fn a_file_that_names_no_store_holds_none() {
        let f = Fixture::new("held-broken");
        for (name, body) in [
            ("empty.hold", ""),
            ("half.hold", r#"{"store": "/x.db"#),
            ("odd.hold", r#"{"store": 3}"#),
            ("record.json", r#"{"store": "/y.db"}"#),
        ] {
            fs::write(f.0.join("services").join(name), body).unwrap();
        }
        assert!(held(&f.0.join("services")).is_empty());
        assert!(held(&f.0.join("nowhere")).is_empty());
    }

    #[test]
    fn a_store_can_be_started_with_the_settings_noted_for_it_or_to_lift_its_hold() {
        let f = Fixture::new("startable");
        let (noted, bare, held) = (f.store("noted.db"), f.store("bare.db"), f.store("held.db"));
        f.note(serde_json::json!([
            {"path": bare, "last_used": "2026-12-20T10:00:00+00:00"},
            {"path": noted, "last_used": "2026-12-19T10:00:00+00:00", "settings": {}},
        ]));
        f.hold("kh", &held);
        let stores = f.gather(&[], &[&noted, &bare, &held]);
        let startable: Vec<bool> = stores.iter().map(|s| s.startable).collect();
        assert_eq!(startable, [true, false, true]);
    }

    #[test]
    fn the_store_the_user_chose_is_listed_and_told_when_nothing_else_names_it() {
        let f = Fixture::new("chose");
        let (mine, theirs) = (f.store("mine.db"), f.store("theirs.db"));
        let told = |chose: Option<&str>, configured: &[&String]| {
            let configured = configured.iter().map(|c| by(c, false)).collect();
            let stores = look(&f.0, &Acts::default(), "2.7.0b1", chose, |_| configured);
            let told = stores
                .into_iter()
                .map(|s| (s.path.clone(), s.chosen, s.state()));
            told.collect::<Vec<_>>()
        };
        let row = |path: &String, chosen| (path.clone(), chosen, State::Paused);
        assert_eq!(told(None, &[]), []);
        assert_eq!(told(Some(&mine), &[]), [row(&mine, true)]);
        assert_eq!(
            told(Some(&mine), &[&theirs, &mine]),
            [row(&theirs, false), row(&mine, true)]
        );
    }

    /// The store at `path`, named by an AI app whose CPersona has no service if `old`.
    fn by(path: &str, old: bool) -> Named {
        Named {
            path: path.into(),
            old,
        }
    }

    #[test]
    fn another_stores_service_does_not_count_for_the_store_the_user_chose() {
        let records = ["/a.db", "/b.db"].map(|store| record_of(1, "token", store));
        let runs = |running: [bool; 2], chose| one_runs(&records, &running, chose);
        assert!(runs([false, true], None));
        assert!(!runs([false, false], None));
        assert!(!runs([false, true], Some("/a.db")));
        assert!(runs([true, false], Some("/a.db")));
    }

    #[test]
    fn a_store_that_only_an_old_cpersona_opens_is_not_told_to_start_by_itself() {
        let f = Fixture::new("old");
        let a = f.store("a.db");
        // One file by another name: Windows tells names apart by their letters alone.
        #[cfg(unix)]
        let link = f.missing("link.db");
        #[cfg(unix)]
        std::os::unix::fs::symlink(&a, &link).unwrap();
        #[cfg(not(unix))]
        let link = f.missing("A.DB");
        let state = |named: &[Named]| {
            let stores = look(&f.0, &Acts::default(), "2.7.0b1", Some(&a), |_| {
                named.to_vec()
            });
            assert_eq!(stores.len(), 1);
            (stores[0].old, stores[0].state())
        };
        assert_eq!(state(&[by(&a, true)]), (true, State::Unstarted));
        let both = [by(&a, true), by(&link, false)];
        assert_eq!(state(&both), (false, State::Paused));
        let both = [by(&a, false), by(&link, true)];
        assert_eq!(state(&both), (false, State::Paused));
        // No AI app read here names it: what opens it is not known.
        assert_eq!(state(&[]), (false, State::Paused));
    }

    #[test]
    fn a_path_is_shown_from_the_home_folder_on_and_in_one_spelling() {
        let short = |path: &str| short_path(Path::new(path), Path::new("/Users/a"));
        let of = |parts: &[&str]| -> String {
            let path: PathBuf = parts.iter().collect();
            path.to_string_lossy().into_owned()
        };
        for path in ["/Users/a/data/m.db", "/Users/a/data//m.db"] {
            assert_eq!(short(path), of(&["~", "data", "m.db"]));
        }
        let root = std::path::MAIN_SEPARATOR_STR;
        assert_eq!(short("/Users/ab/m.db"), of(&[root, "Users", "ab", "m.db"]));
        #[cfg(windows)]
        {
            let short = |path: &str| short_path(Path::new(path), Path::new(r"C:\Users\a"));
            assert_eq!(short(r"C:\Users\a/data/m.db"), r"~\data\m.db");
            assert_eq!(short(r"D:/data\m.db"), r"D:\data\m.db");
        }
        // Elsewhere a name can have it.
        #[cfg(not(windows))]
        assert_eq!(short(r"/Users/a/x\m.db"), r"~/x\m.db");
    }

    #[test]
    fn the_spellings_windows_takes_for_one_path_are_one() {
        let plain = plain_on_windows(r"C:\Users\Ünï\.cpersona\memory.db");
        for same in [
            r"c:\users\ÜNÏ\.CPersona\Memory.db",
            "C:/Users/Ünï/.cpersona/memory.db",
            r"C:\Users\\Ünï\.\.cpersona\memory.db",
            r"\\?\C:\Users\Ünï\.cpersona\memory.db",
        ] {
            assert_eq!(plain_on_windows(same), plain, "{same}");
        }
        for other in [
            r"D:\Users\Ünï\.cpersona\memory.db",
            r"C:\Users\Uni\.cpersona\memory.db",
            r"C:\Users\Ünï\.cpersona\memory-2.db",
            r"C:\Users\Ünï\cpersona\memory.db",
        ] {
            assert_ne!(plain_on_windows(other), plain, "{other}");
        }
        // A share is not the folder of its name on the drive.
        let share = plain_on_windows(r"\\server\share\x");
        assert_eq!(plain_on_windows(r"\\?\UNC\Server\share\x"), share);
        assert_eq!(plain_on_windows("//server/share/x"), share);
        assert_ne!(plain_on_windows(r"\server\share\x"), share);
    }

    #[test]
    fn a_store_named_before_it_is_there_is_one_whatever_way_the_system_spells_it() {
        let f = Fixture::new("not-there-yet");
        let path = f.missing("new.db");
        let other = path.replace(std::path::MAIN_SEPARATOR, "/").to_uppercase();
        assert!(same_file(&path, &path));
        assert_eq!(same_file(&path, &other), cfg!(windows));
        assert!(!same_file(&path, &f.missing("other.db")));
        let line = format!("CPERSONA_DB_PATH='{path}' exec uvx cpersona");
        assert!(has_path(&line, &path));
        assert_eq!(has_path(&line, &other), cfg!(windows));
    }

    #[test]
    fn a_store_that_is_not_there_cannot_be_held() {
        let f = Fixture::new("holdable");
        let (there, runs, held) = (f.store("a.db"), f.missing("runs.db"), f.missing("held.db"));
        let missing = f.missing("new.db");
        f.record("kr", &runs, 40018, 10.0, "2.7.0b1");
        f.hold("kh", &held);
        let stores = f.gather(&[40018], &[&there, &missing, &runs, &held]);
        let holdable: Vec<bool> = stores.iter().map(|s| s.holdable).collect();
        // CPersona takes one it knows by its record or its hold too.
        assert_eq!(holdable, [true, false, true, true]);
    }

    #[test]
    fn a_start_under_way_is_shown_until_the_service_runs() {
        let store = |running, held, act: Option<(Verb, Stage)>| Store {
            path: "/a.db".into(),
            chosen: false,
            old: false,
            version: None,
            behind: false,
            running,
            started_at: None,
            pid: None,
            memory: None,
            last_used: None,
            held,
            holdable: true,
            startable: true,
            act: act.map(|(verb, stage)| Act { verb, stage }),
        };
        let starting = Some((Verb::Start, Stage::Doing));
        assert_eq!(store(false, true, starting).state(), State::Starting);
        assert_eq!(store(false, false, starting).state(), State::Starting);
        assert_eq!(store(true, false, starting).state(), State::Running);
        // Neither a start that failed nor another act under way is a start.
        for act in [(Verb::Start, Stage::Failed), (Verb::Hold, Stage::Doing)] {
            assert_eq!(store(false, true, Some(act)).state(), State::Held);
            assert_eq!(store(false, false, Some(act)).state(), State::Paused);
        }
    }

    #[test]
    fn what_is_asked_of_a_service_is_reached_when_it_is_in_that_state() {
        for (running, held, reached) in [
            (true, false, [false, false, true]),
            (true, true, [false, false, false]),
            (false, true, [true, true, false]),
            (false, false, [true, false, false]),
        ] {
            let store = Store {
                path: "/a.db".into(),
                chosen: false,
                old: false,
                version: None,
                behind: false,
                running,
                started_at: None,
                pid: None,
                memory: None,
                last_used: None,
                held,
                holdable: true,
                startable: true,
                act: None,
            };
            assert_eq!(
                [Verb::Pause, Verb::Hold, Verb::Start].map(|verb| store.reached(verb)),
                reached,
                "running {running}, held {held}"
            );
        }
    }

    #[test]
    fn a_note_tells_whether_its_store_had_settings_besides_its_path() {
        let f = Fixture::new("note-settings");
        let told = |settings: serde_json::Value| {
            f.note(serde_json::json!([{"path": "/x.db", "settings": settings}]));
            let noted = noted(&f.0.join("stores.json"));
            noted[0].settings.as_ref().map(|s| !s.is_empty())
        };
        let path = "CPERSONA_DB_PATH";
        assert_eq!(told(serde_json::json!({path: "/x.db"})), Some(false));
        let more = serde_json::json!({path: "/x.db", "EMBEDDING_MODE": "http"});
        assert_eq!(told(more), Some(true));
        assert_eq!(told(serde_json::Value::Null), None);
    }
}
