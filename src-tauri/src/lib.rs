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
mod update;
mod vectors;
mod window;
mod words;
mod writing;

use std::sync::{Mutex, Once};
use std::thread;
use std::time::{Duration, Instant};

use remotes::Target;
use serde::Serialize;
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

/// What the app can be in the middle of, and is not to be cut off from.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Work {
    /// A setup or a repair of CPersona, or the steps at which the user chooses for one.
    Setup,
    /// The download of the embedding model.
    Model,
    /// The embeddings that a store's records lack.
    Embeddings,
    /// A change of an AI app's settings.
    Settings,
    /// A sign-in to a server.
    SignIn,
    /// The start or the stop of a service, the embedding server's too.
    Service,
    /// A memory that is saved, taken back, locked or unlocked.
    Memory,
    /// The text of a memory that the user has begun to write on the page.
    Draft,
}

/// The work under way that no state of its own tells of.
#[derive(Default)]
struct AtWork(Mutex<Vec<Work>>);

/// One such work, which goes on until this is dropped.
struct Doing<'a> {
    at_work: &'a AtWork,
    work: Work,
}

impl AtWork {
    fn begin(&self, work: Work) -> Doing<'_> {
        self.0.lock().unwrap().push(work);
        Doing {
            at_work: self,
            work,
        }
    }

    fn has(&self, work: Work) -> bool {
        self.0.lock().unwrap().contains(&work)
    }

    /// Whether the page holds `work`, which it alone knows, and can say more than once.
    fn set(&self, work: Work, held: bool) {
        let mut all = self.0.lock().unwrap();
        all.retain(|other| *other != work);
        all.extend(held.then_some(work));
    }
}

impl Drop for Doing<'_> {
    fn drop(&mut self) {
        let mut all = self.at_work.0.lock().unwrap();
        // One of them: two memories can be saved at once.
        if let Some(at) = all.iter().position(|work| *work == self.work) {
            all.swap_remove(at);
        }
    }
}

/// What is under way now that must not be cut off by the end of the app.
fn under_way(app: &tauri::AppHandle) -> Vec<Work> {
    let at_work = app.state::<AtWork>();
    let acts = app.state::<controls::Acts>().any();
    let sets_up = app.state::<provision::Running>().runs();
    let all = [
        (Work::Setup, sets_up || at_work.has(Work::Setup)),
        (Work::Model, app.state::<embedding::Model>().downloads()),
        (
            Work::Embeddings,
            app.state::<vectors::Vectors>().any_press(),
        ),
        (
            Work::Settings,
            app.state::<connections::write::Changing>().any(),
        ),
        (Work::SignIn, remotes::commands::signs_in(app)),
        (Work::Service, acts || at_work.has(Work::Service)),
        (Work::Memory, at_work.has(Work::Memory)),
        (Work::Draft, at_work.has(Work::Draft)),
    ];
    let all = all.into_iter().filter(|(_, goes_on)| *goes_on);
    all.map(|(work, _)| work).collect()
}

/// How long the app's programs are waited for as it ends, one that is only being started too.
/// Each is over in a moment once it was stopped, and the system may end an app that takes long
/// to.
const LAST: Duration = Duration::from_secs(5);

/// Ends the app's own work, so that nothing of it goes on without the app or is left half done.
/// What ends the process without [`tauri::RunEvent::Exit`], as an [`update`] of the app does on
/// Windows, calls it first. It takes a few seconds at most, and a second call waits for the
/// first and does nothing more.
fn end(app: &tauri::AppHandle) {
    static ENDED: Once = Once::new();
    ENDED.call_once(|| {
        let until = Instant::now() + LAST;
        // Side by side, as each can take the time there is.
        thread::scope(|scope| {
            scope.spawn(|| remotes::commands::end(app));
            // A download of the embedding model ends with the app.
            scope.spawn(|| embedding::stop(app, until));
            scope.spawn(|| update::end(app, until));
            app.state::<provision::Running>().end(until);
        });
    });
}

/// `--replace=<version>`: the copy of the app that was just started is of `<version>`, and asks
/// the one that runs to end if that is an older one. No copy asks yet, but the one that is asked
/// is always the older, and nothing can be added to it any more once users have it.
const REPLACE: &str = "--replace=";

/// Whether the app, of the version `own`, makes way for the copy that was started with `args`.
/// It does not while something is `under_way`.
fn makes_way(args: &[String], own: &semver::Version, under_way: impl FnOnce() -> bool) -> bool {
    let asked = args.iter().find_map(|arg| arg.strip_prefix(REPLACE));
    let asked = asked.and_then(|version| semver::Version::parse(version).ok());
    asked.is_some_and(|asked| asked.cmp_precedence(own).is_gt()) && !under_way()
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
        // opens its window instead, or ends where that is a newer copy.
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            let own = &app.package_info().version;
            if makes_way(&args, own, || !under_way(app).is_empty()) {
                app.exit(0);
            } else {
                tray::launched_again(app, general::at_login(args));
            }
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
        .manage(AtWork::default())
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
            // Before the window, whose screens ask for the servers and for a newer version.
            remotes::commands::start(app.handle());
            let was_updated = update::start(app.handle());
            window::open(app)?;
            general::start(app.handle());
            tray::start(app.handle());
            // The window is made hidden (tauri.conf.json), so none flashes up at login.
            let at_login = general::at_login(std::env::args());
            tray::begin(app.handle(), at_login && !was_updated);
            Ok(())
        })
        .on_window_event(tray::on_window_event)
        .invoke_handler(update::keeps_back(tauri::generate_handler![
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
            update::update_state,
            update::update_auto,
            update::update_check,
            update::update_press,
            update::update_draft,
            update::update_setup,
            update::update_after,
            vectors::vectors,
            vectors::vectors_add,
            writing::memory_make,
            writing::memory_take_back,
            writing::memory_lock
        ]))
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

    #[test]
    fn work_goes_on_until_each_of_it_has_ended_whatever_way_it_ends() {
        let at_work = AtWork::default();
        let first = at_work.begin(Work::Memory);
        let second = at_work.begin(Work::Memory);
        let service = at_work.begin(Work::Service);
        drop(first);
        assert!(at_work.has(Work::Memory), "another memory is being saved");
        drop(second);
        assert!(!at_work.has(Work::Memory));
        assert!(at_work.has(Work::Service));
        drop(service);
        let fails = std::panic::catch_unwind(|| {
            let _writes = at_work.begin(Work::Memory);
            // Without the message of a panic.
            std::panic::resume_unwind(Box::new(()));
        });
        assert!(fails.is_err());
        assert!(!at_work.has(Work::Memory) && !at_work.has(Work::Service));
    }

    #[test]
    fn what_the_page_holds_is_held_until_it_says_otherwise_however_often_it_was_said() {
        let at_work = AtWork::default();
        let saves = at_work.begin(Work::Memory);
        for (work, other) in [(Work::Draft, Work::Setup), (Work::Setup, Work::Draft)] {
            at_work.set(other, true);
            at_work.set(work, true);
            at_work.set(work, true);
            assert!(at_work.has(work));
            at_work.set(work, false);
            assert!(!at_work.has(work) && at_work.has(other));
            at_work.set(other, false);
        }
        assert!(at_work.has(Work::Memory));
        drop(saves);
        assert!(!at_work.has(Work::Memory));
    }

    /// Whether an app of the version `own`, with nothing under way, ends for one started with
    /// `args`.
    fn ends_for(own: &str, args: &[&str]) -> bool {
        let args = [&["/apps/cpersona-plus"], args].concat();
        let args: Vec<String> = args.into_iter().map(str::to_owned).collect();
        makes_way(&args, &own.parse().unwrap(), || false)
    }

    #[test]
    fn the_app_makes_way_for_a_newer_copy_alone() {
        for (own, newer) in [
            ("1.0.0-beta.2", "1.0.0"),
            ("1.0.0-beta.2", "1.0.0-beta.10"),
            ("1.0.0-beta.2", "1.0.0-rc.1"),
            ("1.9.4", "1.14.0"),
            ("0.1.0", "1.0.0-beta.1"),
        ] {
            let (newer, older) = (format!("--replace={newer}"), format!("--replace={own}"));
            assert!(ends_for(own, &[&newer]), "{own}, {newer}");
            assert!(ends_for(own, &["--at-login", &newer]), "{own}, {newer}");
            assert!(!ends_for(own, &[&older]), "the same version: {own}");
            let newer = &newer["--replace=".len()..];
            assert!(!ends_for(newer, &[&older]), "{newer}, {older}");
        }
        // The same version, built another time.
        assert!(!ends_for("1.0.0+1", &["--replace=1.0.0+2"]));
    }

    #[test]
    fn what_asks_for_no_version_is_a_launch_as_any_other() {
        for args in [
            &[][..],
            &["--at-login"],
            &["--replace"],
            &["--replace", "9.9.9"],
            &["--replace="],
            &["--replace=9"],
            &["--replace=9.9"],
            &["--replace=v9.9.9"],
            &["--replace= 9.9.9"],
            &["--replace=newest"],
            &["--replaces=9.9.9"],
            &["9.9.9"],
        ] {
            assert!(!ends_for("1.0.0", args), "{args:?}");
        }
    }

    #[test]
    fn the_app_makes_way_for_none_while_something_is_under_way() {
        let own = semver::Version::new(1, 0, 0);
        let asks = ["--replace=1.0.1".to_owned()];
        assert!(!makes_way(&asks, &own, || true));
        assert!(makes_way(&asks, &own, || false));
        // Nothing has to be looked at for a launch that does not ask.
        assert!(!makes_way(&[], &own, || panic!("looked")));
    }
}
