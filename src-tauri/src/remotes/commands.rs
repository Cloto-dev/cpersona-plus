//! What the screens ask for about remote servers.

use serde_json::Value as Json;
use tauri::{AppHandle, Listener, Manager};
use tauri_plugin_opener::OpenerExt;

use super::{Failure, Listed, Probed, Remotes, Removed, Row, SignIn};
use crate::service::ApiError;
use crate::{general, language};

/// Runs `work` away from the threads that answer the screens.
async fn with<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&AppHandle, &Remotes) -> Result<T, Failure> + Send + 'static,
) -> Result<T, Failure> {
    let failed = |message: &str| Failure::ListUnusable {
        message: message.into(),
    };
    tauri::async_runtime::spawn_blocking(move || match app.try_state::<Remotes>() {
        Some(remotes) => work(&app, &remotes),
        None => Err(failed(NO_HOME)),
    })
    .await
    .unwrap_or_else(|_| Err(failed("the app did not end this")))
}

const NO_HOME: &str = "the home folder, or the app's own file, was not found";

/// Makes what the commands use, and has the list name a copy of the app that is there.
pub fn start(app: &AppHandle) {
    let home = app.path().home_dir().ok();
    // CPersona runs it from another folder.
    let copy = general::this_copy(app).filter(|copy| copy.is_absolute());
    match home.zip(copy) {
        Some((home, copy)) => {
            let asked = app.clone();
            let lang = move || language::now(&asked);
            let remotes = Remotes::of_the_app(home, copy, lang);
            remotes.start();
            app.manage(remotes);
            // Its window opens, also as the app is launched again while it runs: that is what
            // CPersona tells the user to do when the copy of the app that the list names is gone.
            let opened = app.clone();
            app.listen_any("shown", move |_| {
                let app = opened.clone();
                // Not here, where the window waits for it.
                tauri::async_runtime::spawn_blocking(move || {
                    app.state::<Remotes>().name_the_helper();
                });
            });
        }
        None => eprintln!("no remote server can be used: {NO_HOME}"),
    }
}

/// The ids of the registered servers, which an AI app can be connected to. None where the list
/// cannot be read.
pub fn ids(app: &AppHandle) -> Vec<String> {
    let remotes = app.try_state::<Remotes>();
    let all = remotes.and_then(|remotes| remotes.list.all().ok());
    let all = all.into_iter().flatten();
    all.map(|remote| remote.id).collect()
}

/// GETs `/api/v1/<route>` of the server `id`, for `api_get`.
pub fn get(
    app: &AppHandle,
    id: &str,
    route: &str,
    query: &[(String, String)],
) -> Result<Json, ApiError> {
    match app.try_state::<Remotes>() {
        Some(remotes) => remotes.get(id, route, query),
        None => Err(ApiError::UnknownRemote {
            message: NO_HOME.into(),
        }),
    }
}

/// The system's browser. The page is one that [`super::oauth`] made of an https address.
fn browser(app: &AppHandle) -> impl Fn(&str) -> Result<(), String> {
    let app = app.clone();
    move |page| {
        let opened = app.opener().open_url(page, None::<&str>);
        opened.map_err(|_| "the browser could not be opened".to_string())
    }
}

/// The registered servers.
#[tauri::command]
pub async fn remotes(app: AppHandle) -> Result<Listed, Failure> {
    with(app, |_, remotes| remotes.listed()).await
}

/// What is at the address `url`, or at that of the registered server `id`, before the user
/// signs in there.
#[tauri::command]
pub async fn remote_probe(
    app: AppHandle,
    url: Option<String>,
    id: Option<String>,
) -> Result<Probed, Failure> {
    with(app, move |_, remotes| match id {
        Some(id) => remotes.probe_again(&id),
        None => remotes.probe(&url.unwrap_or_default()),
    })
    .await
}

/// Registers the server at `url`, once the user is signed in to it. A sign-in in the browser
/// takes until the user is done there, five minutes at most.
#[tauri::command]
pub async fn remote_add(
    app: AppHandle,
    url: String,
    label: String,
    sign_in: SignIn,
) -> Result<Row, Failure> {
    with(app, move |app, remotes| {
        remotes.add(&url, &label, &sign_in, &browser(app))
    })
    .await
}

/// Signs in again to the server `id`.
#[tauri::command]
pub async fn remote_sign_in(app: AppHandle, id: String, sign_in: SignIn) -> Result<Row, Failure> {
    with(app, move |app, remotes| {
        remotes.sign_in(&id, &sign_in, &browser(app))
    })
    .await
}

/// Ends the sign-in that is underway, which then answers `cancelled`: no browser is opened
/// after it, and nothing is registered. One that was already being kept answers as if this
/// had not been asked.
#[tauri::command]
pub async fn remote_cancel(app: AppHandle) -> Result<(), Failure> {
    with(app, |_, remotes| {
        remotes.cancel();
        Ok(())
    })
    .await
}

/// Looks at the server `id` again, as after it was updated.
#[tauri::command]
pub async fn remote_check(app: AppHandle, id: String) -> Result<Row, Failure> {
    with(app, move |_, remotes| remotes.check(&id)).await
}

/// Ends the sign-in to the server `id`, which stays registered.
#[tauri::command]
pub async fn remote_sign_out(app: AppHandle, id: String) -> Result<Row, Failure> {
    with(app, move |_, remotes| remotes.sign_out(&id)).await
}

/// Removes the server `id` and the sign-in to it. While AI apps use it that is done only
/// `anyway`; else the answer names them, and nothing is removed.
#[tauri::command]
pub async fn remote_remove(app: AppHandle, id: String, anyway: bool) -> Result<Removed, Failure> {
    with(app, move |_, remotes| remotes.remove(&id, anyway)).await
}

/// Whether the user is signing in to a server.
pub fn signs_in(app: &AppHandle) -> bool {
    let remotes = app.try_state::<Remotes>();
    remotes.is_some_and(|remotes| remotes.signs_in())
}

/// Before the app ends.
pub fn end(app: &AppHandle) {
    if let Some(remotes) = app.try_state::<Remotes>() {
        remotes.end();
    }
}

#[cfg(test)]
mod tests;
