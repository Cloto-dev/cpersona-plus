//! Choosing the list of tools a store shows AI apps.
//!
//! The screens read the list as they read anything else, through `api_get`. A choice is
//! written to one store, so it goes to the store the screen names, not to whichever
//! service the screens read from by then: that can be another store's, when the first
//! one's service stopped in between.

use tauri::Manager;

use crate::service::{self, ApiError, Record};

/// POSTs `choice` (None: no choice of the store's own) to the service in `records` that
/// serves `store`, and returns its answer, which is the list as it is then. A record a
/// stopped service left behind does not answer, and the next one is asked.
fn choose(
    records: &[Record],
    store: &str,
    choice: Option<&str>,
) -> Result<serde_json::Value, ApiError> {
    let body = serde_json::json!({ "choice": choice });
    let mut answer = Err(ApiError::Unreachable {
        message: "the store's CPersona service is not running".into(),
    });
    for record in records.iter().filter(|r| r.store() == Some(store)) {
        answer = service::post(record, "tool-surface", &body);
        if !matches!(answer, Err(ApiError::Unreachable { .. })) {
            break;
        }
    }
    answer
}

/// Chooses the list `store` shows AI apps that connect from now on: "default" (the
/// short one), "full", or None to leave it to the store's age.
#[tauri::command]
pub async fn tool_surface_choose(
    app: tauri::AppHandle,
    store: String,
    choice: Option<String>,
) -> Result<serde_json::Value, ApiError> {
    let unreachable = |message: String| ApiError::Unreachable { message };
    let home = app
        .path()
        .home_dir()
        .map_err(|e| unreachable(e.to_string()))?;
    tauri::async_runtime::spawn_blocking(move || {
        let records = service::records(&service::service_dir(&home));
        choose(&records, &store, choice.as_deref())
    })
    .await
    .unwrap_or_else(|e| Err(unreachable(e.to_string())))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::service::tests::{record_of, serve_once};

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
}
