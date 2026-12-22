//! The process screen's list: the stores whose CPersona service runs now, and the
//! stores an AI app's MCP settings have CPersona open, each with whether its
//! service runs.
//!
//! The services folder holds a record for each service that runs, which a service
//! removes when it ends; a record can also be left behind by a service that did not
//! end cleanly. A store counts as running only when its record's service answers the
//! proof, which carries no token and is not use: looking does not keep an idle
//! service from stopping. A store an AI app's settings name is listed whether or not
//! its service runs, as the app starts the service when it next uses memory, and
//! even before its file exists, as the app creates it on first use.
//!
//! Nothing else is listed. A record left behind only tells when a listed store's
//! service last started. CPersona's list of stores (`stores.json`) notes every store
//! a server ever opened, test stores and stores no AI app uses among them, the most
//! recently used first; it only tells when a listed store was last used.
//!
//! `stores.json` also holds each store's settings, API keys among them. Only the path
//! and the time are read from it; nothing else, and no record's token, leaves here.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::Manager;

use crate::connections;
use crate::service::{self, Record};

/// A store as the process screen lists it.
#[derive(Debug, Serialize, PartialEq)]
pub struct Store {
    /// The database file, as the first AI app's settings that name it spell it,
    /// else as its running service does. It does not change when the service starts
    /// or stops.
    pub path: String,
    /// The CPersona version its service runs; known only while it runs.
    pub version: Option<String>,
    pub running: bool,
    /// When its service started (seconds since 1970), from its record.
    pub started_at: Option<f64>,
    /// When a server last opened it, from the list of stores.
    pub last_used: Option<String>,
}

/// What the process screen and the menu bar's panel are given: the stores, the home
/// folder their paths are shortened against, and which store the memory screens read.
#[derive(Debug, Serialize)]
pub struct Stores {
    pub home: String,
    pub stores: Vec<Store>,
    /// The listed store the memory screens read from now, as `reader` picks its
    /// service; none when no service runs.
    pub reading: Option<String>,
    /// How many memories that store holds: read from its service only when asked for,
    /// as a read with the token counts as use of the service.
    pub memories: Option<u64>,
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

/// A store the list of stores notes: its path and when it was last used.
#[derive(Debug, Clone, PartialEq)]
pub struct Noted {
    pub path: String,
    pub last_used: Option<String>,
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
            })
        })
        .collect()
}

/// Whether two paths name one file: spelled alike, or the same file reached another
/// way (a link, another case where the system ignores case), as CPersona matches them.
fn same_file(a: &str, b: &str) -> bool {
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
            _ => false,
        }
    }
}

/// The listed store that `path` names, if any: one file reached by two spellings (a
/// link, or another case where the system ignores case) is one store.
fn listed(stores: &[Store], path: &str) -> Option<usize> {
    stores.iter().position(|s| same_file(&s.path, path))
}

/// Whether each of `records`' services runs now, in their order. `alive` is asked once
/// per record, all at once, as a service that does not answer takes seconds to give
/// up on.
fn ask(records: &[Record], alive: impl Fn(&Record) -> bool + Sync) -> Vec<bool> {
    std::thread::scope(|scope| {
        let asks: Vec<_> = records.iter().map(|r| scope.spawn(|| alive(r))).collect();
        asks.into_iter()
            .map(|ask| ask.join().unwrap_or(false))
            .collect()
    })
}

/// Whether each of `records`' services runs now, in their order, told by its proof alone:
/// asking is not use, however often it is done.
pub fn running(records: &[Record]) -> Vec<bool> {
    ask(records, service::answers)
}

/// The stores to list: those whose record's service runs (`running`, as `ask` tells it),
/// and those `configured` names (the stores the AI apps' settings have CPersona open),
/// each once under the first spelling seen, the settings' before the records'. `noted`
/// only gives each listed store its last use.
pub fn gather(
    records: &[Record],
    running: &[bool],
    noted: &[Noted],
    configured: &[String],
) -> Vec<Store> {
    let unlisted = |path: &str| Store {
        path: path.to_string(),
        version: None,
        running: false,
        started_at: None,
        last_used: None,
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
        store.last_used = noted
            .iter()
            .find(|n| same_file(&store.path, &n.path))
            .and_then(|n| n.last_used.clone());
    }
    stores
}

/// The service the memory screens read from now, as they pick it: the one they read
/// last while it still runs, else the last started one that runs (`records` come
/// newest first). The first is not kept for its store: when it has stopped, the
/// screens move to the last started service whatever store it serves, and what is
/// shown of the store they read must follow them.
pub fn reader<'a>(
    records: &'a [Record],
    running: &[bool],
    known: Option<&Record>,
) -> Option<&'a Record> {
    let mut live = records.iter().zip(running).filter(|(_, runs)| **runs);
    let last_read = known.and_then(|k| live.clone().find(|(r, _)| r.same_service(k)));
    last_read.or_else(|| live.next()).map(|(r, _)| r)
}

/// The listed store `record`'s service serves, as the list spells it.
fn listed_store(stores: &[Store], record: &Record) -> Option<String> {
    let i = listed(stores, record.store()?)?;
    Some(stores[i].path.clone())
}

/// The stores to show, and the store the memory screens read, whose service is `current`
/// once they have read one. Only proofs are asked, which are not use, unless `memories`
/// asks for that store's count: then its service is read once, and becomes the one the
/// memory screens read, so the path and the count shown together are of one store.
fn found(
    home: &Path,
    records: &[Record],
    noted: &[Noted],
    configured: &[String],
    current: &Mutex<Option<Record>>,
    memories: bool,
) -> Stores {
    let running = running(records);
    let stores = gather(records, &running, noted, configured);
    let known = current.lock().unwrap().clone();
    let reading = reader(records, &running, known.as_ref());
    let mut count = None;
    if let Some(record) = reading
        && memories
        && let Ok(overview) = service::get(record, "overview", &[])
    {
        *current.lock().unwrap() = Some(record.clone());
        count = overview["counts"]["memories"].as_u64();
    }
    Stores {
        home: home.to_string_lossy().into_owned(),
        reading: reading.and_then(|r| listed_store(&stores, r)),
        memories: count,
        stores,
    }
}

/// The stores whose service runs and those the AI apps' settings name, each with
/// whether its service runs now (see `found`).
#[tauri::command]
pub async fn services(app: tauri::AppHandle, memories: Option<bool>) -> Result<Stores, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = app.path().home_dir().map_err(|e| e.to_string())?;
        Ok(found(
            &home,
            &service::records(&service::service_dir(&home)),
            &noted(&stores_path(&home)),
            &connections::configured_stores(&connections::Places::of_this_computer(home.clone())),
            &app.state::<crate::Current>().0,
            memories == Some(true),
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use std::sync::Arc;

    use super::*;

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
            gather(&records, &running, &noted, &configured)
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
                version: Some("2.7.0b1".into()),
                running: true,
                started_at: Some(10.0),
                last_used: Some("2026-12-20T10:00:00+00:00".into()),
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
                version: None,
                running: false,
                started_at: None,
                last_used: Some("2026-12-19T10:00:00+00:00".into()),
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
                version: None,
                running: false,
                started_at: Some(20.0),
                last_used: None,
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
            let stores = gather(&records, &ask(&records, |_| true), &[], &[]);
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
            reading: None,
            memories: None,
        })
        .unwrap();
        for secret in [
            "token",
            "fixture-token-value",
            "settings",
            "fixture-api-key-value",
        ] {
            assert!(!shown.contains(secret), "{secret} in {shown}");
        }
        assert!(shown.contains("\"running\":true"), "{shown}");
    }

    /// The records in the fixture's services folder, newest first, with whether each
    /// one's service runs (those on `live` ports) and the one whose port is `port`.
    fn asked(f: &Fixture, live: &[u16]) -> (Vec<Record>, Vec<bool>) {
        let records = service::records(&f.0.join("services"));
        let running = ask(&records, |r| live.contains(&r.port));
        (records, running)
    }

    fn port_of(records: &[Record], port: u16) -> &Record {
        records.iter().find(|r| r.port == port).unwrap()
    }

    #[test]
    fn the_screens_keep_reading_the_service_they_read_last_while_it_runs() {
        let f = Fixture::new("reader-kept");
        let (a, b) = (f.store("a.db"), f.store("b.db"));
        f.record("a", &a, 40020, 10.0, "2.7.0b1");
        f.record("b", &b, 40021, 20.0, "2.7.0b1");
        let (records, running) = asked(&f, &[40020, 40021]);
        let known = port_of(&records, 40020).clone();
        // Not the last started one: the one read last.
        let read = reader(&records, &running, Some(&known)).unwrap();
        assert_eq!(read.port, 40020);
        // With nothing read yet, the last started one.
        assert_eq!(reader(&records, &running, None).unwrap().port, 40021);
        // With nothing running, none.
        assert!(reader(&records, &[false, false], Some(&known)).is_none());
    }

    #[test]
    fn when_the_service_read_last_has_stopped_the_last_started_one_is_read_whatever_its_store() {
        let f = Fixture::new("reader-moved");
        let (a, b) = (f.store("a.db"), f.store("b.db"));
        // Read last: a service for a.db that has since stopped. Another one for a.db
        // started after it, and one for b.db after that.
        f.record("a1", &a, 40022, 5.0, "2.7.0b1");
        f.record("a2", &a, 40023, 10.0, "2.7.0b1");
        f.record("b1", &b, 40024, 20.0, "2.7.0b1");
        let (records, running) = asked(&f, &[40023, 40024]);
        let known = port_of(&records, 40022).clone();
        let read = reader(&records, &running, Some(&known)).unwrap();
        // As the memory screens do (they look for the last started service), not the
        // other service for the store read last: its path would be shown with the
        // count read from b.db.
        assert_eq!(read.port, 40024);
        let stores = gather(&records, &running, &[], &[]);
        assert_eq!(listed_store(&stores, read), Some(b));
    }

    #[test]
    fn a_service_that_starts_again_on_the_same_port_is_another_service() {
        let f = Fixture::new("reader-token");
        let a = f.store("a.db");
        f.record("a", &a, 40025, 10.0, "2.7.0b1");
        let records = service::records(&f.0.join("services"));
        let earlier: Record = serde_json::from_value(serde_json::json!({
            "store": a, "port": 40025, "token": "an-earlier-token", "started_at": 1, "proof": 1,
        }))
        .unwrap();
        assert!(!earlier.same_service(&records[0]));
        assert!(records[0].clone().same_service(&records[0]));
    }

    #[cfg(unix)]
    #[test]
    fn the_store_read_is_named_as_the_list_spells_it() {
        let f = Fixture::new("reader-link");
        let real = f.store("real.db");
        let link = f.missing("link.db");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        f.record("r", &real, 40026, 10.0, "2.7.0b1");
        let (records, running) = asked(&f, &[40026]);
        let stores = gather(&records, &running, &[], std::slice::from_ref(&link));
        let read = reader(&records, &running, None).unwrap();
        assert_eq!(listed_store(&stores, read), Some(link));
    }

    /// A stand-in for a running service whose store holds `memories`, and the requests
    /// it was sent after a proof: those are use of the service.
    fn stand_in(memories: u64) -> (u16, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let asked = Arc::new(Mutex::new(Vec::new()));
        let noted = asked.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                loop {
                    let mut head = String::new();
                    while !head.ends_with("\r\n\r\n") {
                        if reader.read_line(&mut head).unwrap_or(0) == 0 {
                            break;
                        }
                    }
                    if head.is_empty() {
                        break;
                    }
                    let proof = head.starts_with("POST /api/v1/proof ");
                    let body = if proof {
                        let mut nonce = [0u8; 32];
                        reader.read_exact(&mut nonce).unwrap();
                        service::proof_answer("fixture-token-value", &nonce, port)
                    } else {
                        noted.lock().unwrap().push(head);
                        serde_json::json!({ "counts": { "memories": memories } }).to_string()
                    };
                    let length = body.len();
                    let _ = write!(
                        stream,
                        "HTTP/1.1 200 OK\r\ncontent-length: {length}\r\n\r\n{body}"
                    );
                    // The client asks once and reads to the end of the connection.
                    if !proof {
                        break;
                    }
                }
            }
        });
        (port, asked)
    }

    /// What the fixture's records make `services` answer.
    fn answer(f: &Fixture, current: &Mutex<Option<Record>>, memories: bool) -> Stores {
        let records = service::records(&f.0.join("services"));
        found(&f.0, &records, &[], &[], current, memories)
    }

    #[test]
    fn the_count_is_read_only_when_it_is_asked_for() {
        let f = Fixture::new("count-asked");
        let a = f.store("a.db");
        let (port, asked) = stand_in(1234);
        f.record("a", &a, port, 10.0, "2.7.0b1");
        let current = Mutex::new(None);

        // As the process screen asks every few seconds: nothing but proofs.
        let looked = answer(&f, &current, false);
        assert_eq!((looked.reading, looked.memories), (Some(a.clone()), None));
        assert!(looked.stores[0].running);
        assert_eq!(*asked.lock().unwrap(), Vec::<String>::new());
        assert!(current.lock().unwrap().is_none());

        let counted = answer(&f, &current, true);
        assert_eq!((counted.reading, counted.memories), (Some(a), Some(1234)));
        let asked = asked.lock().unwrap();
        assert_eq!(asked.len(), 1, "{asked:?}");
        assert!(asked[0].starts_with("GET /api/v1/overview HTTP/1.1\r\n"));
        assert_eq!(current.lock().unwrap().as_ref().unwrap().port, port);
    }

    #[test]
    fn the_count_is_of_the_store_it_is_shown_with() {
        // The screens last read a service for a.db that has stopped. Since then another
        // one started for a.db, and after it one for b.db, which the screens read next.
        let f = Fixture::new("count-store");
        let (a, b) = (f.store("a.db"), f.store("b.db"));
        let gone = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        f.record("a1", &a, gone.local_addr().unwrap().port(), 5.0, "2.7.0b1");
        drop(gone);
        f.record("a2", &a, stand_in(3).0, 10.0, "2.7.0b1");
        f.record("b1", &b, stand_in(5).0, 20.0, "2.7.0b1");
        let last_read = service::records(&f.0.join("services")).pop().unwrap();
        assert_eq!(last_read.started_at, 5.0);
        let shown = answer(&f, &Mutex::new(Some(last_read)), true);
        assert_eq!((shown.reading, shown.memories), (Some(b), Some(5)));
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
            }]
        );
    }
}
