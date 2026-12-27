mod computer;
mod connections;
mod controls;
mod embedding;
mod general;
mod instructions;
mod language;
mod memory;
mod processes;
mod provision;
mod remotes;
mod service;
mod tool_surface;
mod tray;
mod vectors;
mod window;
mod words;
mod writing;

use std::sync::{Mutex, Once};
use std::thread;
use std::time::Duration;

use remotes::Target;
use service::{ApiError, Record};
use tauri::Manager;

/// The service the screens read from, once one has been found.
#[derive(Default)]
struct Current(Mutex<Option<Record>>);

/// The path of the store the user chose in the setup, which is the one the screens show.
fn chosen(app: &tauri::AppHandle) -> Option<String> {
    general::chosen_store(app).map(|chosen| chosen.path)
}

/// Whether the screens may read from the service of `record`: only from the `chosen` store's
/// where one was chosen, also while that one does not run. Another store's memories would be
/// taken for the user's own.
fn may_show(record: &Record, chosen: Option<&str>) -> bool {
    chosen.is_none_or(|store| record.serves(store))
}

fn find(app: &tauri::AppHandle) -> Option<Record> {
    let home = app.path().home_dir().ok()?;
    let mut found = service::records(&service::service_dir(&home));
    let store = chosen(app);
    found.retain(|r| may_show(r, store.as_deref()));
    service::first_running(&found).map(|(r, _)| r)
}

/// The services that run now, the one found last first while it runs, then the newest. Told by
/// the proof alone, as asking which run must not count as use.
fn running_services(app: &tauri::AppHandle) -> Vec<Record> {
    let Ok(home) = app.path().home_dir() else {
        return Vec::new();
    };
    let known = app.state::<Current>().0.lock().unwrap().clone();
    let mut found = service::records(&service::service_dir(&home));
    found.splice(..0, known);
    let running = processes::running(&found);
    let told = found.into_iter().zip(running);
    told.filter_map(|(r, runs)| runs.then_some(r)).collect()
}

/// How long the setup is waited for as the app ends. It is over in a moment once its program
/// was stopped, and the system may end an app that takes long to.
const LAST: Duration = Duration::from_secs(5);

/// Ends the app's own work, so that nothing of it goes on without the app or is left half done.
/// What ends the process without [`tauri::RunEvent::Exit`], as an update of the app does on
/// Windows, calls it first. It takes a few seconds at most, and a second call waits for the
/// first and does nothing more.
fn end(app: &tauri::AppHandle) {
    static ENDED: Once = Once::new();
    ENDED.call_once(|| {
        // Side by side, as each can take the time there is.
        thread::scope(|scope| {
            scope.spawn(|| remotes::commands::end(app));
            // A download of the embedding model ends with the app.
            embedding::stop(app);
            app.state::<provision::Running>().end(LAST);
        });
    });
}

/// GET `/api/v1/<route>` from the running service, the chosen store's where one was chosen,
/// or from the remote server `target` names. The service found last is asked first; when it
/// cannot be reached, the services are looked for again once.
#[tauri::command]
async fn api_get(
    app: tauri::AppHandle,
    route: String,
    query: Vec<(String, String)>,
    target: Option<Target>,
) -> Result<serde_json::Value, ApiError> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(Target::Remote { id }) = target {
            return remotes::commands::get(&app, &id, &route, &query);
        }
        let state = app.state::<Current>();
        let known = state.0.lock().unwrap().clone();
        let store = chosen(&app);
        if let Some(record) = known.filter(|r| may_show(r, store.as_deref())) {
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

/// Which AI apps are on this computer, whether each one's MCP settings already
/// start CPersona, and whether CPersona+'s entry may be added. Only the
/// classification comes back: no path and no settings value.
#[tauri::command]
async fn connections_status(app: tauri::AppHandle) -> Result<Vec<connections::write::Row>, String> {
    tauri::async_runtime::spawn_blocking(move || connections::write::rows(&app))
        .await
        .map_err(|_| "the AI apps could not be looked for".to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // First of all: a relay that asks for a token starts no app, and an app that runs is not
    // told of it.
    if let Some(code) = remotes::helper::run() {
        std::process::exit(code);
    }
    tauri::Builder::default()
        // First, so a second launch ends before it opens anything: the running app
        // opens its window instead.
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            tray::launched_again(app, general::at_login(args));
        }))
        // Starts the app at login while the user has that turned on.
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .arg(general::AT_LOGIN)
                .build(),
        )
        // Hands links that open a new window to the system's browser, within the
        // addresses the capability allows.
        .plugin(tauri_plugin_opener::init())
        .manage(Current::default())
        .manage(embedding::Model::default())
        .manage(provision::Running::default())
        .manage(tray::Tray::default())
        .manage(controls::Acts::default())
        .manage(controls::Asked::default())
        .manage(controls::Renewed::default())
        .manage(vectors::Vectors::default())
        .manage(writing::MadeHere::default())
        .manage(connections::write::Changing::default())
        .setup(|app| {
            // Before the window, whose screens ask for the servers.
            remotes::commands::start(app.handle());
            window::open(app)?;
            general::start(app.handle());
            tray::start(app.handle());
            // The window is made hidden (tauri.conf.json), so none flashes up at login.
            tray::begin(app.handle(), general::at_login(std::env::args()));
            Ok(())
        })
        .on_window_event(tray::on_window_event)
        .invoke_handler(tauri::generate_handler![
            api_get,
            connections_status,
            embedding::embedding_status,
            embedding::embedding_install,
            connections::write::connect_app,
            connections::write::disconnect_app,
            connections::write::switch::plan_switch,
            connections::write::switch::switch_app,
            connections::write::switch::undo_switch,
            computer::computer,
            general::general,
            general::general_set,
            language::language,
            language::language_set,
            processes::services,
            controls::service_act,
            controls::service_renew,
            provision::provision_state,
            provision::provision_run,
            provision::first_run::setup_store,
            provision::first_run::setup_choose_store,
            provision::first_run::setup_service,
            provision::terminal::terminal_command,
            provision::terminal::terminal_command_add,
            provision::terminal::terminal_command_remove,
            remotes::commands::remotes,
            remotes::commands::remote_probe,
            remotes::commands::remote_add,
            remotes::commands::remote_sign_in,
            remotes::commands::remote_cancel,
            remotes::commands::remote_check,
            remotes::commands::remote_sign_out,
            remotes::commands::remote_remove,
            tool_surface::store_choose,
            tool_surface::store_clear_recalls,
            tool_surface::tool_surface_instructions,
            vectors::vectors,
            vectors::vectors_add,
            writing::memory_make,
            writing::memory_take_back,
            writing::memory_lock
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|_app, _event| {
            if let tauri::RunEvent::Exit = _event {
                end(_app);
            }
            // The Dock icon was clicked, or the app launched again from the Finder.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                tray::open_window(_app);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use service::tests::record_of;

    #[test]
    fn the_screens_show_the_chosen_store_or_none() {
        let old = record_of(1, "t", "/s/old.db");
        assert!(may_show(&old, Some("/s/old.db")));
        assert!(!may_show(&old, Some("/s/new.db")));
        assert!(may_show(&old, None));
    }
}
