//! Choosing the list of tools a store shows AI apps, and what the choice would leave
//! behind: the AI apps' instructions that name a tool the short list does not show.
//!
//! The screens read the list as they read anything else, through `api_get`. A choice is
//! written to one store, so it goes to the store the screen names, not to whichever
//! service the screens read from by then: that can be another store's, when the first
//! one's service stopped in between.

use std::path::PathBuf;

use tauri::Manager;

use crate::connections::Places;
use crate::instructions::{self, Instructions};
use crate::service::{self, ApiError, Record};

/// Puts a question to the service in `records` that serves `store`, whichever way either
/// spells it. A record a stopped service left behind does not answer, and the next one is
/// asked.
pub fn of_store<T>(
    records: &[Record],
    store: &str,
    ask: impl Fn(&Record) -> Result<T, ApiError>,
) -> Result<T, ApiError> {
    let mut answer = Err(ApiError::Unreachable {
        message: "the store's CPersona service is not running".into(),
    });
    for record in records.iter().filter(|r| r.serves(store)) {
        answer = ask(record);
        if !matches!(answer, Err(ApiError::Unreachable { .. })) {
            break;
        }
    }
    answer
}

/// POSTs `choice` (None: no choice of the store's own) to the store's service, and returns
/// its answer, which is the list as it is then.
fn choose(
    records: &[Record],
    store: &str,
    choice: Option<&str>,
) -> Result<serde_json::Value, ApiError> {
    let body = serde_json::json!({ "choice": choice });
    of_store(records, store, |r| service::post(r, "tool-surface", &body))
}

/// The tools of the full list that the short one leaves out, from the two lists as the
/// store's service shows them, so that they are the ones of the version that runs.
fn left_out(records: &[Record], store: &str) -> Result<Vec<String>, ApiError> {
    of_store(records, store, |r| {
        let short = service::tools(r, "default")?;
        let mut names = service::tools(r, "full")?;
        names.retain(|name| !short.contains(name));
        Ok(names)
    })
}

/// Chooses the list `store` shows AI apps that connect from now on: "default" (the
/// short one), "full", or None to leave it to the store's age.
#[tauri::command]
pub async fn tool_surface_choose(
    app: tauri::AppHandle,
    store: String,
    choice: Option<String>,
) -> Result<serde_json::Value, ApiError> {
    with_records(app, move |_, records| {
        choose(&records, &store, choice.as_deref())
    })
    .await
}

/// Which AI apps' instructions name a tool the short list leaves out, by `store`'s service.
/// Only a state for each app and tools' names come back, nothing else from the files.
#[tauri::command]
pub async fn tool_surface_instructions(
    app: tauri::AppHandle,
    store: String,
) -> Result<Vec<Instructions>, ApiError> {
    with_records(app, move |home, records| {
        let tools = left_out(&records, &store)?;
        Ok(instructions::naming(Places::of_this_computer(home), tools))
    })
    .await
}

/// Runs `work` with the home folder and the services recorded in it, away from the threads
/// that answer the screens.
pub async fn with_records<T: Send + 'static>(
    app: tauri::AppHandle,
    work: impl FnOnce(PathBuf, Vec<Record>) -> Result<T, ApiError> + Send + 'static,
) -> Result<T, ApiError> {
    let unreachable = |message: String| ApiError::Unreachable { message };
    let home = app
        .path()
        .home_dir()
        .map_err(|e| unreachable(e.to_string()))?;
    tauri::async_runtime::spawn_blocking(move || {
        let records = service::records(&service::service_dir(&home));
        work(home, records)
    })
    .await
    .unwrap_or_else(|e| Err(unreachable(e.to_string())))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::service::tests::{record_of, serve_each, serve_once};

    #[test]
    fn a_choice_goes_to_the_service_of_the_store_that_was_named() {
        let (theirs, other) = serve_once("t", 200, r#"{"surface":"other"}"#);
        let (ours, served) = serve_once("t", 200, r#"{"surface":"full"}"#);
        let gone = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let left_behind = gone.local_addr().unwrap().port();
        drop(gone);
        let records = [
            record_of(theirs, "t", "/b.db"),
            record_of(left_behind, "t", "/a.db"),
            record_of(ours, "t", "/a.db"),
        ];
        let answer = choose(&records, "/a.db", Some("full")).unwrap();
        assert_eq!(answer["surface"], "full");
        let request = served.join().unwrap();
        assert!(request.starts_with("POST /api/v1/tool-surface "));
        assert!(request.ends_with("\r\n\r\n{\"choice\":\"full\"}"));

        // No choice of the store's own is said, not left out.
        choose(&records, "/b.db", None).unwrap();
        assert!(other.join().unwrap().ends_with("{\"choice\":null}"));
        assert!(matches!(
            choose(&records, "/c.db", None),
            Err(ApiError::Unreachable { .. })
        ));
    }

    #[test]
    fn a_refusal_is_the_answer_and_no_other_service_is_asked() {
        let (port, served) = serve_once("t", 403, r#"{"ok":false,"error":"Not the owner."}"#);
        let records = [record_of(port, "t", "/a.db"), record_of(1, "t", "/a.db")];
        assert_eq!(
            choose(&records, "/a.db", Some("default")),
            Err(ApiError::Http {
                status: 403,
                message: "Not the owner.".into()
            })
        );
        served.join().unwrap();
    }

    #[test]
    fn what_the_short_list_leaves_out_comes_from_the_stores_own_service() {
        const SHORT: &str = r#"{"result":{"tools":[{"name":"store"},{"name":"read_ops"}]}}"#;
        const FULL: &str =
            r#"{"result":{"tools":[{"name":"store"},{"name":"recall"},{"name":"check_health"}]}}"#;
        let (port, served) = serve_each("t", 200, [SHORT, FULL]);
        let records = [record_of(1, "t", "/b.db"), record_of(port, "t", "/a.db")];
        assert_eq!(
            left_out(&records, "/a.db").unwrap(),
            ["recall", "check_health"]
        );
        let asked = served.join().unwrap();
        assert!(asked[0].contains("\r\nX-CPersona-Tool-Surface: default\r\n"));
        assert!(asked[1].contains("\r\nX-CPersona-Tool-Surface: full\r\n"));
        // Without the store's service there are no names, which is not "none left out".
        assert!(matches!(
            left_out(&records, "/b.db"),
            Err(ApiError::Unreachable { .. })
        ));
    }
}
