mod connections;
mod embedding;
mod instructions;
mod processes;
mod provision;
mod service;
mod tool_surface;
mod tray;

use std::sync::Mutex;

use service::{ApiError, Record};
use tauri::Manager;

/// The service the screens read from, once one has been found.
#[derive(Default)]
struct Current(Mutex<Option<Record>>);

fn find(app: &tauri::AppHandle) -> Option<Record> {
    let home = app.path().home_dir().ok()?;
    service::first_running(&service::records(&service::service_dir(&home))).map(|(r, _)| r)
}

/// GET `/api/v1/<route>` from the running service. The service found last is asked
/// first; when it cannot be reached, the services are looked for again once.
#[tauri::command]
async fn api_get(
    app: tauri::AppHandle,
    route: String,
    query: Vec<(String, String)>,
) -> Result<serde_json::Value, ApiError> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Current>();
        let known = state.0.lock().unwrap().clone();
        if let Some(record) = known {
            match service::get(&record, &route, &query) {
                Err(ApiError::Unreachable { .. }) => {}
                answer => return answer,
            }
        }
        let found = find(&app);
        *state.0.lock().unwrap() = found.clone();
        match found {
            Some(record) => service::get(&record, &route, &query),
            None => Err(ApiError::Unreachable {
                message: "no running CPersona service was found".into(),
            }),
        }
    })
    .await
    .unwrap_or_else(|e| {
        Err(ApiError::Unreachable {
            message: e.to_string(),
        })
    })
}

/// Which AI apps are on this computer and whether each one's MCP settings
/// already start CPersona. Only the classification comes back: no path and no
/// settings value.
#[tauri::command]
async fn connections_status(app: tauri::AppHandle) -> Result<Vec<connections::AppStatus>, String> {
    let home = app
        .path()
        .home_dir()
        .map_err(|_| "the home folder could not be found".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        connections::status(&connections::Places::of_this_computer(home))
    })
    .await
    .map_err(|_| "the AI apps could not be looked for".to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // First, so a second launch ends before it opens anything: the running app
        // opens its window instead.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            tray::open_window(app)
        }))
        // Hands links that open a new window to the system's browser, within the
        // addresses the capability allows.
        .plugin(tauri_plugin_opener::init())
        .manage(Current::default())
        .manage(embedding::Model::default())
        .manage(provision::Running::default())
        .manage(tray::Tray::default())
        .setup(|app| {
            // Without its icon the app still works, and ends when its window closes.
            if let Err(e) = tray::build(app.handle()) {
                eprintln!("no icon in the menu bar or the tray: {e}");
            }
            Ok(())
        })
        .on_window_event(tray::on_window_event)
        .invoke_handler(tauri::generate_handler![
            api_get,
            connections_status,
            embedding::embedding_status,
            embedding::embedding_install,
            processes::services,
            provision::provision_state,
            provision::provision_run,
            tool_surface::tool_surface_choose,
            tool_surface::tool_surface_instructions
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|_app, _event| {
            // A download of the embedding model ends with the app.
            if let tauri::RunEvent::Exit = _event {
                embedding::stop(_app);
            }
            // The Dock icon was clicked, or the app launched again from the Finder.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                tray::open_window(_app);
            }
        });
}
