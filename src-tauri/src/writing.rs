//! What the user writes to a store from the app: a memory of their own, whether a memory is
//! locked, and taking back a memory they just made. Each is one request to the write route
//! of the store's service, which runs the tools an AI app would have called.
//!
//! The screens name one of these acts and never an operation of the route, so they cannot
//! have the app edit or delete a memory it did not make itself.

use std::collections::HashSet;
use std::sync::Mutex;

use serde::Serialize;
use serde_json::{Value, json};
use tauri::Manager;

use crate::service::{self, ApiError, Record};
use crate::tool_surface::{of_store, with_records};
use crate::{AtWork, Work};

/// In bytes, what a service reads of a request where it was not set otherwise.
const READS_AT_MOST: usize = 4 * 1024 * 1024;

/// The memories made since the app started, by store, agent and id: the only ones it deletes.
#[derive(Default)]
pub struct MadeHere(Mutex<HashSet<(String, String, i64)>>);

impl MadeHere {
    fn add(&self, store: String, agent: String, id: i64) {
        self.0.lock().unwrap().insert((store, agent, id));
    }

    /// Runs `delete` on a memory that was made here, and on no other one.
    fn take_back(
        &self,
        store: &str,
        agent: &str,
        id: i64,
        delete: impl FnOnce() -> Result<(), Unwritten>,
    ) -> Result<(), Unwritten> {
        let which = (store.into(), agent.into(), id);
        if !self.0.lock().unwrap().contains(&which) {
            return Err(Unwritten::Refused {
                message: "this memory was not made in the app since it started".into(),
            });
        }
        delete()?;
        self.0.lock().unwrap().remove(&which);
        Ok(())
    }
}

/// What became of a memory the user made.
#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "is", rename_all = "lowercase")]
pub enum Made {
    /// `locked` is how the memory is now, also where the lock that was asked for failed;
    /// `shortened` when the text was longer than the store keeps.
    Saved {
        id: i64,
        locked: bool,
        shortened: bool,
    },
    /// The store has this text already, in the memory `id` where the service names it.
    Same { id: Option<i64> },
}

/// Why the store was not changed.
#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Unwritten {
    /// The service that runs is from before this could be asked of it.
    Old,
    /// A client has had the service write nothing for a time.
    Paused,
    /// The service's access table does not let its owner's programs write this.
    Denied,
    /// The agent has no memory by that number any more.
    Gone,
    /// The text is only what the service leaves out of every text.
    Empty,
    /// The request is over what the service reads of one.
    Long,
    /// Another program was writing to the store for all of the time that is waited.
    Busy,
    /// The disk has no room for it.
    Full,
    /// The service took the request and did not do it, for another reason, in its words.
    Refused { message: String },
    /// The request did not get that far.
    Unreachable { message: String },
}

impl From<ApiError> for Unwritten {
    fn from(error: ApiError) -> Self {
        match error {
            ApiError::Unreachable { message }
            // These are of a remote server, and nothing is written to one from here.
            | ApiError::AuthExpired { message }
            | ApiError::Untrusted { message }
            | ApiError::NotOpen { message, .. }
            | ApiError::LegacyServer { message, .. }
            | ApiError::PerSubject { message }
            | ApiError::LocalOnly { message }
            | ApiError::UnknownRemote { message }
            | ApiError::UnreadRemote { message }
            | ApiError::KeychainUnavailable { message } => Unwritten::Unreachable { message },
            // The route refuses a request whole when it does not know an operation or a key
            // of it, and there is no route before that. The app sends no other malformed one.
            ApiError::Http {
                status: 400 | 404, ..
            } => Unwritten::Old,
            ApiError::Http { status: 413, .. } => Unwritten::Long,
            // It is stopping, and runs nothing more.
            ApiError::Http {
                status: 503,
                message,
            } => Unwritten::Unreachable { message },
            ApiError::Http { message, .. } => Unwritten::Refused { message },
        }
    }
}

/// Runs `ops` on the memories `agent` has in `store` and gives each one's answer.
fn run(
    records: &[Record],
    store: &str,
    agent: &str,
    ops: &[Value],
) -> Result<Vec<Value>, Unwritten> {
    let body = json!({ "agent_id": agent, "ops": ops });
    let answer = of_store(records, store, |r| {
        service::post(r, "batch", &body).map_err(|why| match why {
            // The service hangs up on one, and its answer is then lost with what was not read.
            ApiError::Unreachable { .. } if body.to_string().len() > READS_AT_MOST => {
                ApiError::Http {
                    status: 413,
                    message: String::new(),
                }
            }
            why => why,
        })
    })?;
    match answer["results"].as_array() {
        Some(results) if results.len() == ops.len() => Ok(results.clone()),
        _ => Err(refusal(&answer)),
    }
}

/// Why an operation was not done. A pause has a field of its own and the access table a code;
/// the others are told by the service's few words for them, or by SQLite's.
fn refusal(answer: &Value) -> Unwritten {
    if answer["persisted"] == false {
        return Unwritten::Paused;
    }
    let said = ["reason", "error"].iter().find_map(|k| answer[k].as_str());
    match said.unwrap_or("the service did not say why") {
        "permission_denied" => Unwritten::Denied,
        "empty after sanitization" => Unwritten::Empty,
        "database is locked" => Unwritten::Busy,
        "database or disk is full" => Unwritten::Full,
        said if said.starts_with("Memory ") && said.contains(" not found") => Unwritten::Gone,
        said => Unwritten::Refused {
            message: said.into(),
        },
    }
}

/// An operation's answer when it did what it was asked. One that a session's pause skipped
/// is answered as a success, with nothing written.
fn done(answer: &Value) -> Result<&Value, Unwritten> {
    if answer["ok"] == true && answer["persisted"] != false {
        Ok(answer)
    } else {
        Err(refusal(answer))
    }
}

/// Stores `text` as the user's own among the memories of `agent`, open to every project.
/// The store keeps one copy of a text, also of one an AI app wrote. The lock is a request
/// of its own, since one that goes with the text also locks the copy that is there already.
fn make(
    records: &[Record],
    store: &str,
    agent: &str,
    text: &str,
    lock: bool,
) -> Result<Made, Unwritten> {
    let add = json!({
        "op": "add",
        "content": text,
        "source": { "type": "User" },
    });
    let answers = run(records, store, agent, &[add])?;
    let answer = &answers[0];
    if let Some(id) = answer["existing_id"].as_i64() {
        return Ok(Made::Same { id: Some(id) });
    }
    let answer = done(answer)?;
    if answer["result"] == "skipped" {
        return Ok(Made::Same {
            id: answer["id"].as_i64(),
        });
    }
    let Some(id) = answer["id"].as_i64() else {
        return Err(refusal(answer));
    };
    Ok(Made::Saved {
        id,
        // It is saved whatever becomes of the lock.
        locked: lock && set_lock(records, store, agent, id, true).is_ok(),
        shortened: answer["truncated"] == true,
    })
}

/// Deletes the memory `id`, which was made here, also when it was locked as it was made.
fn take_back(records: &[Record], store: &str, agent: &str, id: i64) -> Result<(), Unwritten> {
    let ops = ["unlock", "delete"].map(|op| json!({ "op": op, "memory_id": id }));
    let answers = run(records, store, agent, &ops)?;
    done(&answers[1]).map(|_| ())
}

fn set_lock(
    records: &[Record],
    store: &str,
    agent: &str,
    id: i64,
    locked: bool,
) -> Result<(), Unwritten> {
    let op = if locked { "lock" } else { "unlock" };
    let answers = run(
        records,
        store,
        agent,
        &[json!({ "op": op, "memory_id": id })],
    )?;
    done(&answers[0]).map(|_| ())
}

/// As `with_records`, for work that fails in the ways a write does, and is not to be cut off.
async fn writing<T: Send + 'static>(
    app: tauri::AppHandle,
    work: impl FnOnce(&[Record]) -> Result<T, Unwritten> + Send + 'static,
) -> Result<T, Unwritten> {
    with_records(app.clone(), move |_, records| {
        let at_work = app.state::<AtWork>();
        let _writes = at_work.begin(Work::Memory);
        Ok(work(&records))
    })
    .await?
}

/// Makes a memory of the user's own in `store`, locked when `lock` says so.
#[tauri::command]
pub async fn memory_make(
    app: tauri::AppHandle,
    store: String,
    agent: String,
    text: String,
    lock: bool,
) -> Result<Made, Unwritten> {
    let to = (store.clone(), agent.clone());
    let made = writing(app.clone(), move |records| {
        make(records, &store, &agent, &text, lock)
    })
    .await?;
    if let Made::Saved { id, .. } = made {
        app.state::<MadeHere>().add(to.0, to.1, id);
    }
    Ok(made)
}

/// Deletes a memory that was made since the app started, and no other.
#[tauri::command]
pub async fn memory_take_back(
    app: tauri::AppHandle,
    store: String,
    agent: String,
    id: i64,
) -> Result<(), Unwritten> {
    writing(app.clone(), move |records| {
        app.state::<MadeHere>().take_back(&store, &agent, id, || {
            take_back(records, &store, &agent, id)
        })
    })
    .await
}

/// Locks a memory of `agent`, so that no AI app changes or deletes it, or unlocks it.
#[tauri::command]
pub async fn memory_lock(
    app: tauri::AppHandle,
    store: String,
    agent: String,
    id: i64,
    locked: bool,
) -> Result<(), Unwritten> {
    writing(app, move |records| {
        set_lock(records, &store, &agent, id, locked)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::service::tests::{record_of, serve_each, serve_once};

    const STORE: &str = "/a.db";

    /// What `act` gives with a service that answers `says`, and the body it was sent.
    fn told<T>(
        status: u16,
        says: &'static str,
        act: impl FnOnce(&[Record]) -> Result<T, Unwritten>,
    ) -> (Result<T, Unwritten>, Value) {
        let (port, served) = serve_once("t", status, says);
        let out = act(&[record_of(1, "t", "/b.db"), record_of(port, "t", STORE)]);
        let request = served.join().unwrap();
        assert!(request.starts_with("POST /api/v1/batch "), "{request}");
        let body = request.split_once("\r\n\r\n").unwrap().1;
        (out, serde_json::from_str(body).unwrap())
    }

    fn made(says: &'static str) -> Result<Made, Unwritten> {
        told(200, says, |r| make(r, STORE, "a", "x", false)).0
    }

    fn saved(locked: bool, shortened: bool) -> Made {
        Made::Saved {
            id: 7,
            locked,
            shortened,
        }
    }

    fn refused<T>(message: &str) -> Result<T, Unwritten> {
        Err(Unwritten::Refused {
            message: message.into(),
        })
    }

    #[test]
    fn a_memory_is_stored_as_the_users_own_in_the_store_that_was_named() {
        let (out, body) = told(
            200,
            r#"{"ok":true,"results":[{"ok":true,"result":"stored","id":7}]}"#,
            |r| make(r, STORE, "notes", "to \"keep\"\n2", false),
        );
        assert_eq!(out, Ok(saved(false, false)));
        let add = json!({"op": "add", "content": "to \"keep\"\n2", "source": {"type": "User"}});
        assert_eq!(body, json!({"agent_id": "notes", "ops": [add]}));
        assert_eq!(
            made(r#"{"results":[{"ok":true,"result":"stored","id":7,"truncated":true}]}"#),
            Ok(saved(false, true))
        );
    }

    #[test]
    fn a_memory_is_locked_once_it_is_saved_and_kept_where_that_fails() {
        for (says, locked) in [
            (r#"{"results":[{"ok":true,"locked_id":7}]}"#, true),
            (r#"{"results":[{"ok":false,"error":"no"}]}"#, false),
        ] {
            let stored = r#"{"results":[{"ok":true,"result":"stored","id":7}]}"#;
            let (port, served) = serve_each("t", 200, [stored, says]);
            let out = make(&[record_of(port, "t", STORE)], STORE, "a", "x", true);
            assert_eq!(out, Ok(saved(locked, false)));
            let ops = served.join().unwrap().into_iter().map(|request| {
                let body = request.split_once("\r\n\r\n").unwrap().1;
                serde_json::from_str::<Value>(body).unwrap()["ops"].clone()
            });
            let add = json!([{"op": "add", "content": "x", "source": {"type": "User"}}]);
            let lock = json!([{"op": "lock", "memory_id": 7}]);
            assert_eq!(ops.collect::<Vec<_>>(), [add, lock]);
        }
    }

    #[test]
    fn a_copy_that_is_there_already_is_not_locked() {
        // The stand-in answers one request alone, so a second one would fail here.
        let same = r#"{"results":[{"ok":true,"result":"skipped","id":3}]}"#;
        let (out, body) = told(200, same, |r| make(r, STORE, "a", "x", true));
        assert_eq!(out, Ok(Made::Same { id: Some(3) }));
        assert_eq!(body["ops"][0].get("lock"), None);
    }

    #[test]
    fn only_a_memory_that_was_made_here_is_deleted_and_once() {
        let here = MadeHere::default();
        here.add(STORE.into(), "a".into(), 5);
        let other = "this memory was not made in the app since it started";
        for (store, agent, id) in [("/b.db", "a", 5), (STORE, "b", 5), (STORE, "a", 6)] {
            let out = here.take_back(store, agent, id, || panic!("asked for"));
            assert_eq!(out, refused(other), "{store} {agent} {id}");
        }
        // One that failed can be tried again.
        assert_eq!(
            here.take_back(STORE, "a", 5, || refused("no")),
            refused("no")
        );
        assert_eq!(here.take_back(STORE, "a", 5, || Ok(())), Ok(()));
        let again = here.take_back(STORE, "a", 5, || panic!("asked for"));
        assert_eq!(again, refused(other));
    }

    #[test]
    fn a_text_that_is_there_already_is_told_with_the_memory_that_has_it() {
        // The user's own copy, one that names no id, and one an AI app wrote.
        for (says, id) in [
            (
                r#"{"results":[{"ok":true,"result":"skipped","id":3}]}"#,
                Some(3),
            ),
            (r#"{"results":[{"ok":true,"result":"skipped"}]}"#, None),
            (
                r#"{"results":[{"ok":false,"result":"rejected","reason":"r","existing_id":4}]}"#,
                Some(4),
            ),
        ] {
            assert_eq!(made(says), Ok(Made::Same { id }), "{says}");
        }
    }

    #[test]
    fn what_was_not_written_is_not_told_as_saved() {
        let other = |message: &str| Unwritten::Refused {
            message: message.into(),
        };
        // A pause answers as a success, with an id that names no memory.
        for (says, why) in [
            (
                r#"{"results":[{"ok":true,"result":"skipped","id":0,"persisted":false,"reason":"paused"}]}"#,
                Unwritten::Paused,
            ),
            (
                r#"{"results":[{"ok":false,"result":"rejected","reason":"empty content"}]}"#,
                other("empty content"),
            ),
            (
                r#"{"results":[{"ok":false,"result":"rejected","reason":"empty after sanitization"}]}"#,
                Unwritten::Empty,
            ),
            (
                r#"{"results":[{"ok":false,"error":"permission_denied","tool":"store","result":"rejected"}]}"#,
                Unwritten::Denied,
            ),
            (
                r#"{"results":[{"ok":false,"error":"database is locked"}]}"#,
                Unwritten::Busy,
            ),
            (
                r#"{"results":[{"ok":false,"error":"database or disk is full"}]}"#,
                Unwritten::Full,
            ),
            (
                r#"{"results":[{"ok":true,"result":"stored"}]}"#,
                other("the service did not say why"),
            ),
            (r#"{"ok":false,"error":"no"}"#, other("no")),
            (r#"{"results":[]}"#, other("the service did not say why")),
        ] {
            assert_eq!(made(says), Err(why), "{says}");
        }
    }

    #[test]
    fn a_memory_that_is_gone_is_told_as_that() {
        let gone = r#"{"results":[{"ok":false,"error":"Memory 5 not found, not owned by agent, or locked"}]}"#;
        for locked in [true, false] {
            let (out, _) = told(200, gone, |r| set_lock(r, STORE, "a", 5, locked));
            assert_eq!(out, Err(Unwritten::Gone));
        }
        let gone = r#"{"results":[{"ok":false,"error":"Memory 5 not found, not owned by agent, or locked"},{"ok":false,"error":"Memory 5 not found, not owned by agent, or locked"}]}"#;
        let (out, _) = told(200, gone, |r| take_back(r, STORE, "a", 5));
        assert_eq!(out, Err(Unwritten::Gone));
    }

    #[test]
    fn a_text_that_ends_the_connection_is_told_as_too_long() {
        // Nothing is at that port, as where the service hung up.
        let records = [record_of(1, "t", STORE)];
        let made = |text: &str| make(&records, STORE, "a", text, false);
        assert_eq!(made(&"x".repeat(READS_AT_MOST)), Err(Unwritten::Long));
        let short = made(&"x".repeat(READS_AT_MOST - 1000));
        assert!(matches!(short, Err(Unwritten::Unreachable { .. })));
    }

    #[test]
    fn only_a_memory_that_is_not_there_is_told_as_gone() {
        let other = "Memory is out of its limits";
        let why = refusal(&json!({"ok": false, "error": other}));
        let message = other.to_string();
        assert_eq!(why, Unwritten::Refused { message });
    }

    #[test]
    fn the_screens_are_told_of_each_reason_by_one_word() {
        let told = |why: Unwritten| serde_json::to_value(why).unwrap()["kind"].clone();
        assert_eq!(
            [
                told(Unwritten::Paused),
                told(Unwritten::Denied),
                told(Unwritten::Gone),
                told(Unwritten::Empty),
                told(Unwritten::Long),
                told(Unwritten::Busy),
                told(Unwritten::Full),
            ],
            ["paused", "denied", "gone", "empty", "long", "busy", "full"]
        );
    }

    #[test]
    fn a_service_from_before_these_writes_is_told_from_one_that_fails() {
        let error = r#"{"ok":false,"error":"why"}"#;
        for (status, expected) in [
            (400, Unwritten::Old),
            (404, Unwritten::Old),
            (413, Unwritten::Long),
            (
                503,
                Unwritten::Unreachable {
                    message: "why".into(),
                },
            ),
            (
                403,
                Unwritten::Refused {
                    message: "why".into(),
                },
            ),
            (
                500,
                Unwritten::Refused {
                    message: "why".into(),
                },
            ),
        ] {
            let (out, _) = told(status, error, |r| set_lock(r, STORE, "a", 1, true));
            assert_eq!(out, Err(expected), "{status}");
        }
        assert!(matches!(
            set_lock(&[record_of(1, "t", "/b.db")], STORE, "a", 1, true),
            Err(Unwritten::Unreachable { .. })
        ));
    }

    #[test]
    fn a_memory_is_locked_and_unlocked_by_its_number() {
        for (locked, op, key) in [
            (true, "lock", "locked_id"),
            (false, "unlock", "unlocked_id"),
        ] {
            let says: &'static str =
                Box::leak(format!(r#"{{"results":[{{"ok":true,"{key}":5}}]}}"#).into_boxed_str());
            let (out, body) = told(200, says, |r| set_lock(r, STORE, "a", 5, locked));
            assert_eq!(out, Ok(()));
            let ops = json!([{"op": op, "memory_id": 5}]);
            assert_eq!(body, json!({"agent_id": "a", "ops": ops}));
        }
        let paused = r#"{"results":[{"ok":true,"locked_id":null,"persisted":false,"reason":"p"}]}"#;
        let (out, _) = told(200, paused, |r| set_lock(r, STORE, "a", 5, true));
        assert_eq!(out, Err(Unwritten::Paused));
    }

    #[test]
    fn a_memory_that_was_locked_as_it_was_made_can_be_taken_back() {
        let gone = r#"{"results":[{"ok":true,"unlocked_id":5},{"ok":true,"deleted_id":5}]}"#;
        let (out, body) = told(200, gone, |r| take_back(r, STORE, "a", 5));
        assert_eq!(out, Ok(()));
        let ops = json!([{"op": "unlock", "memory_id": 5}, {"op": "delete", "memory_id": 5}]);
        assert_eq!(body["ops"], ops);
        let kept = r#"{"results":[{"ok":true,"unlocked_id":5},{"ok":false,"error":"gone"}]}"#;
        let (out, _) = told(200, kept, |r| take_back(r, STORE, "a", 5));
        assert_eq!(out, refused("gone"));
    }
}
