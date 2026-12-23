mod computer;
mod connections;
mod controls;
mod embedding;
mod general;
mod instructions;
mod processes;
mod provision;
mod service;
mod tool_surface;
mod tray;
mod vectors;
mod window;

use std::sync::Mutex;

use service::{ApiError, Record};
use tauri::Manager;

/// The service the screens read from, once one has been found.
#[derive(Default)]
struct Current(Mutex<Option<Record>>);

/// The path of the store the user chose in the setup, which the screens show while its
/// service runs, whatever else does.
fn chosen(app: &tauri::AppHandle) -> Option<String> {
    general::chosen_store(app).map(|chosen| chosen.path)
}

/// `found`, with the services of the `chosen` store first and else in the same order.
fn chosen_first(mut found: Vec<Record>, chosen: Option<&str>) -> Vec<Record> {
    found.sort_by_key(|r| !chosen.is_some_and(|store| r.serves(store)));
    found
}

/// Whether the screens go on with the service they `read` from: not when it is of another
/// store than the `chosen` one, and that one's service `runs` too.
fn goes_on(
    read: &Record,
    chosen: Option<&str>,
    found: impl FnOnce() -> Vec<Record>,
    runs: impl Fn(&Record) -> bool,
) -> bool {
    match chosen {
        Some(store) if !read.serves(store) => !found().iter().any(|r| r.serves(store) && runs(r)),
        _ => true,
    }
}

fn find(app: &tauri::AppHandle) -> Option<Record> {
    let home = app.path().home_dir().ok()?;
    let found = service::records(&service::service_dir(&home));
    let found = chosen_first(found, chosen(app).as_deref());
    service::first_running(&found).map(|(r, _)| r)
}

/// The services that run now, the one the screens read from first: the chosen store's, then
/// the one found last while it runs, then the newest. Told by the proof alone, as asking which run must not
/// count as use.
fn running_services(app: &tauri::AppHandle) -> Vec<Record> {
    let Ok(home) = app.path().home_dir() else {
        return Vec::new();
    };
    let known = app.state::<Current>().0.lock().unwrap().clone();
    let mut found = service::records(&service::service_dir(&home));
    found.splice(..0, known);
    let found = chosen_first(found, chosen(app).as_deref());
    let running = processes::running(&found);
    let told = found.into_iter().zip(running);
    told.filter_map(|(r, runs)| runs.then_some(r)).collect()
}

/// GET `/api/v1/<route>` from the running service. The service found last is asked first,
/// unless the user chose another store whose service runs too; when it cannot be reached,
/// the services are looked for again once.
#[tauri::command]
async fn api_get(
    app: tauri::AppHandle,
    route: String,
    query: Vec<(String, String)>,
) -> Result<serde_json::Value, ApiError> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Current>();
        let known = state.0.lock().unwrap().clone();
        let records = || {
            let home = app.path().home_dir();
            home.map_or_else(
                |_| Vec::new(),
                |home| service::records(&service::service_dir(&home)),
            )
        };
        let store = chosen(&app);
        let runs = |r: &Record| processes::running(std::slice::from_ref(r)) == [true];
        if let Some(record) = known.filter(|r| goes_on(r, store.as_deref(), records, runs)) {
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
        .manage(vectors::Vectors::default())
        .manage(connections::write::Changing::default())
        .setup(|app| {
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
            processes::services,
            controls::service_act,
            controls::embedding_pause,
            provision::provision_state,
            provision::provision_run,
            provision::first_run::setup_store,
            provision::first_run::setup_choose_store,
            provision::first_run::setup_service,
            provision::terminal::terminal_command,
            provision::terminal::terminal_command_add,
            provision::terminal::terminal_command_remove,
            tool_surface::tool_surface_choose,
            tool_surface::tool_surface_instructions,
            vectors::vectors,
            vectors::vectors_add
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

#[cfg(test)]
mod tests {
    use super::*;
    use service::tests::record_of;

    #[test]
    fn the_screens_show_the_chosen_store_while_its_service_runs() {
        let record = |port, store| record_of(port, "t", store);
        let found = || {
            vec![
                record(1, "/s/old.db"),
                record(2, "/s/new.db"),
                record(3, "/s/c.db"),
            ]
        };
        let ports = |chosen| -> Vec<u16> {
            chosen_first(found(), chosen)
                .iter()
                .map(|r| r.port)
                .collect()
        };
        assert_eq!(ports(Some("/s/new.db")), [2, 1, 3]);
        assert_eq!(ports(Some("/s/none.db")), [1, 2, 3]);
        assert_eq!(ports(None), [1, 2, 3]);

        let (all, none) = (|_: &Record| true, |_: &Record| false);
        let old = record(1, "/s/old.db");
        assert!(!goes_on(&old, Some("/s/new.db"), found, all));
        // It does not run: what there is to show is shown.
        assert!(goes_on(&old, Some("/s/new.db"), found, none));
        // Only another store's service runs.
        assert!(goes_on(&old, Some("/s/new.db"), found, |r| r.port != 2));
        assert!(goes_on(&old, Some("/s/none.db"), found, all));
        // Nothing is looked for when it is the chosen one, or none was chosen.
        let not_looked = || -> Vec<Record> { panic!("looked for") };
        assert!(goes_on(&old, Some("/s/old.db"), not_looked, all));
        assert!(goes_on(&old, None, not_looked, all));
    }
}
