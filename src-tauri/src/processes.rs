//! The process screen's list: the stores this user's CPersona knows, each with
//! whether its service runs now.
//!
//! Two lists name stores. The services folder holds a record for each service that
//! runs, which a service removes when it ends; a record can also be left behind by a
//! service that did not end cleanly. CPersona's list of stores (`stores.json`) notes
//! every store a server opened, the most recently used first, and keeps it after the
//! service ends. A store counts as running only when its record's service answers the
//! proof, which carries no token and is not use: looking does not keep an idle
//! service from stopping.
//!
//! `stores.json` also holds each store's settings, API keys among them. Only the path
//! and the time are read from it; nothing else, and no record's token, leaves here.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::Manager;

use crate::service::{self, Record};

/// A store as the process screen lists it.
#[derive(Debug, Serialize, PartialEq)]
pub struct Store {
    /// The database file, as the list of stores spells it, else as its service does.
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
}

/// The stores `file` notes, in its order. A list that cannot be read is no list: the
/// stores that run are still found through their records.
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

/// The stores to list: those noted whose file is still there, and those a record
/// names. `alive` tells whether a record's service runs now; it is asked once per
/// record, all at once, as a service that does not answer takes seconds to give up on.
pub fn gather(
    records: &[Record],
    noted: &[Noted],
    alive: impl Fn(&Record) -> bool + Sync,
) -> Vec<Store> {
    let running: Vec<bool> = std::thread::scope(|scope| {
        let asks: Vec<_> = records.iter().map(|r| scope.spawn(|| alive(r))).collect();
        asks.into_iter()
            .map(|ask| ask.join().unwrap_or(false))
            .collect()
    });
    let mut stores: Vec<Store> = Vec::new();
    for n in noted.iter().filter(|n| Path::new(&n.path).is_file()) {
        // CPersona folds its rows by spelling only, so one file can be noted twice
        // (through a link, or in another case where the system ignores case). The
        // first row is the most recently used: its spelling and time are kept.
        if stores.iter().any(|s| same_file(&s.path, &n.path)) {
            continue;
        }
        stores.push(Store {
            path: n.path.clone(),
            version: None,
            running: false,
            started_at: None,
            last_used: n.last_used.clone(),
        });
    }
    for (record, running) in records.iter().zip(running) {
        let Some(path) = record.store() else {
            continue;
        };
        let at = stores.iter().position(|s| same_file(&s.path, path));
        let store = match at {
            Some(i) => &mut stores[i],
            // A record left by a service that ended uncleanly, for a store that is
            // gone, names nothing to manage.
            None if !running && !Path::new(path).is_file() => continue,
            None => {
                stores.push(Store {
                    path: path.to_string(),
                    version: None,
                    running: false,
                    started_at: None,
                    last_used: None,
                });
                stores.last_mut().unwrap()
            }
        };
        let newer = store.started_at.is_none_or(|t| record.started_at > t);
        if running && (!store.running || newer) {
            store.running = true;
            store.version = record.version().map(str::to_string);
            store.started_at = Some(record.started_at);
        } else if !store.running && newer {
            // When the service last started, so a store left only by its record
            // still has a place in the order.
            store.started_at = Some(record.started_at);
        }
    }
    stores
}

/// The stores this user's CPersona knows, each with whether its service runs now.
#[tauri::command]
pub async fn services(app: tauri::AppHandle) -> Result<Stores, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = app.path().home_dir().map_err(|e| e.to_string())?;
        let records = service::records(&service::service_dir(&home));
        let noted = noted(&stores_path(&home));
        Ok(Stores {
            home: home.to_string_lossy().into_owned(),
            stores: gather(&records, &noted, service::answers),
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

        /// The list, with the services on `live` ports running.
        fn gather(&self, live: &[u16]) -> Vec<Store> {
            let records = service::records(&self.0.join("services"));
            let noted = noted(&self.0.join("stores.json"));
            gather(&records, &noted, |r| live.contains(&r.port))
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
    fn noted_stores_are_listed_and_a_running_one_carries_its_version() {
        let f = Fixture::new("noted");
        let (a, b) = (f.store("a.db"), f.store("b.db"));
        f.note(serde_json::json!([
            {"path": b, "last_used": "2026-12-20T10:00:00+00:00"},
            {"path": a, "last_used": "2026-12-19T10:00:00+00:00"},
        ]));
        f.record("ka", &a, 40001, 10.0, "2.7.0b1");
        let stores = f.gather(&[40001]);
        assert_eq!(
            brief(&stores),
            [
                ("b.db".into(), false, None),
                ("a.db".into(), true, Some("2.7.0b1"))
            ]
        );
        assert_eq!(stores[1].started_at, Some(10.0));
        assert_eq!(
            stores[0].last_used.as_deref(),
            Some("2026-12-20T10:00:00+00:00")
        );
    }

    #[test]
    fn a_record_whose_service_is_gone_shows_a_stopped_store_without_a_version() {
        let f = Fixture::new("leftover");
        let a = f.store("a.db");
        f.record("ka", &a, 40002, 10.0, "2.7.0b1");
        assert_eq!(
            f.gather(&[]),
            [Store {
                path: a,
                version: None,
                running: false,
                started_at: Some(10.0),
                last_used: None,
            }]
        );
    }

    #[test]
    fn stores_whose_file_is_gone_are_left_out_unless_they_run() {
        let f = Fixture::new("gone");
        let (gone, left, runs) = (
            f.missing("gone.db"),
            f.missing("left.db"),
            f.missing("runs.db"),
        );
        f.note(serde_json::json!([{"path": gone, "last_used": "2026-12-20T10:00:00+00:00"}]));
        f.record("kl", &left, 40003, 10.0, "2.7.0b1");
        f.record("kr", &runs, 40004, 20.0, "2.7.0b1");
        assert_eq!(
            brief(&f.gather(&[40004])),
            [("runs.db".into(), true, Some("2.7.0b1"))]
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_record_and_a_note_that_name_one_file_differently_are_one_store() {
        let f = Fixture::new("link");
        let real = f.store("real.db");
        let link = f.missing("link.db");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        f.note(serde_json::json!([{"path": link, "last_used": "2026-12-20T10:00:00+00:00"}]));
        f.record("kr", &real, 40005, 10.0, "2.7.0b1");
        // Listed once, under the spelling the list of stores uses.
        assert_eq!(
            brief(&f.gather(&[40005])),
            [("link.db".into(), true, Some("2.7.0b1"))]
        );
    }

    #[cfg(unix)]
    #[test]
    fn two_notes_that_name_one_file_differently_are_one_store() {
        let f = Fixture::new("twonotes");
        let real = f.store("real.db");
        let link = f.missing("link.db");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        f.note(serde_json::json!([
            {"path": link, "last_used": "2026-12-20T10:00:00+00:00"},
            {"path": real, "last_used": "2026-12-19T10:00:00+00:00"},
        ]));
        f.record("kr", &real, 40009, 10.0, "2.7.0b1");
        let stores = f.gather(&[40009]);
        // Listed once, under the first (most recently used) row's spelling and time.
        assert_eq!(brief(&stores), [("link.db".into(), true, Some("2.7.0b1"))]);
        assert_eq!(
            stores[0].last_used.as_deref(),
            Some("2026-12-20T10:00:00+00:00")
        );
    }

    #[test]
    fn two_notes_that_differ_only_in_case_are_one_store_where_case_is_ignored() {
        let f = Fixture::new("case");
        let upper = f.store("Case.db");
        let lower = f.missing("case.db");
        if !Path::new(&lower).is_file() {
            // This file system tells case apart: the two rows name two files.
            return;
        }
        f.note(serde_json::json!([
            {"path": lower, "last_used": "2026-12-20T10:00:00+00:00"},
            {"path": upper, "last_used": "2026-12-19T10:00:00+00:00"},
        ]));
        f.record("ku", &upper, 40010, 10.0, "2.7.0b1");
        assert_eq!(
            brief(&f.gather(&[40010])),
            [("case.db".into(), true, Some("2.7.0b1"))]
        );
    }

    #[test]
    fn of_two_records_for_one_store_the_running_one_tells_its_state() {
        let f = Fixture::new("two");
        let a = f.store("a.db");
        // A newer record left behind, and the service that runs now.
        f.record("old", &a, 40006, 20.0, "2.7.0a2");
        f.record("new", &a, 40007, 10.0, "2.7.0b1");
        let stores = f.gather(&[40007]);
        assert_eq!(brief(&stores), [("a.db".into(), true, Some("2.7.0b1"))]);
        assert_eq!(stores[0].started_at, Some(10.0));
    }

    #[test]
    fn neither_a_token_nor_a_noted_setting_reaches_the_screen() {
        let f = Fixture::new("secrets");
        let a = f.store("a.db");
        f.note(serde_json::json!([{
            "path": a, "last_used": "2026-12-20T10:00:00+00:00",
            "settings": {"EMBEDDING_API_KEY": "fixture-api-key-value"},
        }]));
        f.record("ka", &a, 40008, 10.0, "2.7.0b1");
        let shown = serde_json::to_string(&Stores {
            home: "/home/someone".into(),
            stores: f.gather(&[40008]),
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
            }]
        );
    }
}
