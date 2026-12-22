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
//! `stores.json` also holds each store's settings, API keys among them. They are read
//! only to be compared with an AI app's ([`Settings`]); of what is read here only paths,
//! times and versions leave this process, and no record's token.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::Manager;

use crate::connections;
use crate::service::{self, Record, Settings};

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

/// What the process screen is given: the stores, and the home folder their paths are
/// shortened against.
#[derive(Debug, Serialize)]
pub struct Stores {
    pub home: String,
    pub stores: Vec<Store>,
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

/// The stores whose service runs and those the AI apps' settings name, each with
/// whether its service runs now.
#[tauri::command]
pub async fn services(app: tauri::AppHandle) -> Result<Stores, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = app.path().home_dir().map_err(|e| e.to_string())?;
        let records = service::records(&service::service_dir(&home));
        let noted = noted(&stores_path(&home));
        let configured =
            connections::configured_stores(&connections::Places::of_this_computer(home.clone()));
        Ok(Stores {
            home: home.to_string_lossy().into_owned(),
            stores: gather(&records, &running(&records), &noted, &configured),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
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
