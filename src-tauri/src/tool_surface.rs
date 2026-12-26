//! What a store's owner chooses for it from the app: the list of tools it shows AI apps, and
//! whether its recalls are recorded; those that were can be deleted. And what the choice of the list would leave behind: the
//! AI apps' instructions that name a tool the short list does not show.
//!
//! The screens read a choice as they read anything else, through `api_get`. A choice or a
//! deletion is for one store, so it goes to the store the screen names, not to whichever
//! service the screens read from by then: that can be another store's, when the first
//! one's service stopped in between.

use std::path::PathBuf;

use tauri::Manager;

use crate::connections::Places;
use crate::instructions::{self, Instructions};
use crate::remotes::on_this_computer;
use crate::service::{self, ApiError, Record};

/// Puts a question to the service in `records` that serves `store`, whichever way either
/// spells it. A record a stopped service left behind does not answer, and the next one is
/// asked. All that changes a store from the app, or asks for a change, comes through here, so
/// a server on another computer is refused here ([`on_this_computer`]).
pub fn of_store<T>(
    records: &[Record],
    store: &str,
    ask: impl Fn(&Record) -> Result<T, ApiError>,
) -> Result<T, ApiError> {
    on_this_computer(store)?;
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

/// The routes of the service that take a choice of the store's owner, by the name the
/// screens read them at. The screens can write to no other route.
#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Route {
    /// "default" (the short list) or "full"; without a choice the store's age decides.
    ToolSurface,
    /// Whether recalls are recorded; without a choice they are not.
    Recalls,
}

/// POSTs `choice` (null: no choice of the store's own) to the store's service, which knows
/// what can be chosen, and returns its answer: the setting as it is then.
fn choose(
    records: &[Record],
    store: &str,
    route: Route,
    choice: &serde_json::Value,
) -> Result<serde_json::Value, ApiError> {
    let route = match route {
        Route::ToolSurface => "tool-surface",
        Route::Recalls => "recalls",
    };
    let body = serde_json::json!({ "choice": choice });
    of_store(records, store, |r| service::post(r, route, &body))
}

/// Has the store's service delete every recall it kept, and returns its answer: how many
/// there were, and the recording as it is then.
fn clear_recalls(records: &[Record], store: &str) -> Result<serde_json::Value, ApiError> {
    let body = serde_json::json!({ "clear": true });
    of_store(records, store, |r| service::post(r, "recalls", &body))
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

/// Makes a choice for `store`, or takes its own back with a null.
#[tauri::command]
pub async fn store_choose(
    app: tauri::AppHandle,
    store: String,
    route: Route,
    choice: serde_json::Value,
) -> Result<serde_json::Value, ApiError> {
    with_records(app, move |_, records| {
        choose(&records, &store, route, &choice)
    })
    .await
}

/// Deletes the recalls `store` has kept. A command of its own, as it cannot be undone: what
/// the screens send as a choice stays a choice whatever it is, and this one takes nothing
/// that could make it another request.
#[tauri::command]
pub async fn store_clear_recalls(
    app: tauri::AppHandle,
    store: String,
) -> Result<serde_json::Value, ApiError> {
    with_records(app, move |_, records| clear_recalls(&records, &store)).await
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
    use serde_json::json;

    /// A route as the screens name it.
    fn route(name: &str) -> Route {
        serde_json::from_value(json!(name)).unwrap()
    }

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
        let answer = choose(&records, "/a.db", route("tool-surface"), &json!("full")).unwrap();
        assert_eq!(answer["surface"], "full");
        let request = served.join().unwrap();
        assert!(request.starts_with("POST /api/v1/tool-surface "));
        assert!(request.ends_with("\r\n\r\n{\"choice\":\"full\"}"));

        // No choice of the store's own is said, not left out.
        choose(&records, "/b.db", route("tool-surface"), &json!(null)).unwrap();
        assert!(other.join().unwrap().ends_with("{\"choice\":null}"));
        assert!(matches!(
            choose(&records, "/c.db", route("tool-surface"), &json!(null)),
            Err(ApiError::Unreachable { .. })
        ));
    }

    #[test]
    fn nothing_is_changed_on_a_server_on_another_computer() {
        // Not for want of a service: one is asked for any store of this computer.
        for store in ["r_7f3a9c2e", "https://memory.example"] {
            for refused in [
                choose(&[], store, route("recalls"), &json!(true)),
                clear_recalls(&[], store),
                of_store(&[], store, |_| Ok(json!({}))),
            ] {
                let refused = matches!(refused, Err(ApiError::LocalOnly { .. }));
                assert!(refused, "{store}");
            }
        }
    }

    #[test]
    fn whether_recalls_are_recorded_is_chosen_as_a_yes_a_no_or_none() {
        for (choice, body) in [
            (json!(true), r#"{"choice":true}"#),
            (json!(false), r#"{"choice":false}"#),
            (json!(null), r#"{"choice":null}"#),
        ] {
            let (port, served) = serve_once("t", 200, r#"{"recording":{"recalls":true}}"#);
            let records = [record_of(port, "t", "/a.db")];
            let answer = choose(&records, "/a.db", route("recalls"), &choice).unwrap();
            assert_eq!(answer["recording"]["recalls"], true);
            let request = served.join().unwrap();
            assert!(request.starts_with("POST /api/v1/recalls "));
            assert!(request.ends_with(&format!("\r\n\r\n{body}")));
        }
        // The screens cannot have the app write anywhere else.
        assert!(serde_json::from_value::<Route>(json!("batch")).is_err());
    }

    #[test]
    fn what_was_recorded_is_deleted_in_the_store_that_was_named_and_only_when_asked() {
        let (theirs, other) = serve_once("t", 200, r#"{"cleared":9}"#);
        let (ours, served) = serve_once("t", 200, r#"{"ok":true,"cleared":3}"#);
        let records = [
            record_of(theirs, "t", "/b.db"),
            record_of(ours, "t", "/a.db"),
        ];
        assert_eq!(clear_recalls(&records, "/a.db").unwrap()["cleared"], 3);
        let request = served.join().unwrap();
        assert!(request.starts_with("POST /api/v1/recalls "));
        assert!(request.ends_with("\r\n\r\n{\"clear\":true}"));
        assert!(matches!(
            clear_recalls(&records, "/c.db"),
            Err(ApiError::Unreachable { .. })
        ));

        // Whatever the screens send as a choice does not become a deletion.
        choose(&records, "/b.db", route("recalls"), &json!({"clear": true})).unwrap();
        let request = other.join().unwrap();
        assert!(request.ends_with("\r\n\r\n{\"choice\":{\"clear\":true}}"));
    }

    #[test]
    fn a_refusal_is_the_answer_and_no_other_service_is_asked() {
        let (port, served) = serve_once("t", 403, r#"{"ok":false,"error":"Not the owner."}"#);
        let records = [record_of(port, "t", "/a.db"), record_of(1, "t", "/a.db")];
        assert_eq!(
            choose(&records, "/a.db", route("tool-surface"), &json!("default")),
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
