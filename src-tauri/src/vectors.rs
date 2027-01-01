//! The embeddings of a store's records, for the process screen: how many records lack one,
//! whether something makes them now, and having the missing ones made.
//!
//! Only the store's service knows, so the question goes to the service of the store the
//! screen names, not to the one the other screens read from. It carries the token, counts
//! as use and has the service read every vector it holds, so the screen says when to ask
//! (`src/process/vectors.ts`); the look that repeats while the screen is open does not.
//!
//! Of the answer only states and numbers are taken. Why something failed is in CPersona's
//! words, which can hold a path or a server's address with a key in it: those texts are
//! not read here, so they reach neither the screen nor a log.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::controls::Stage;
use crate::embedding;
use crate::remotes::on_this_computer;
use crate::service::{self, ApiError, Record};
use crate::tool_surface::{of_store, with_records};

/// The checks whose repair makes the embeddings that are missing.
const CHECKS: [&str; 2] = ["null_embedding", "null_episode_embedding"];
/// How long the answer to that repair is waited for. It comes once up to 5,000 memories and
/// 5,000 episodes were embedded, hours on a slow computer. A service that ends closes the
/// connection; this only keeps one that hangs from being shown at work for ever.
const REPAIR_LIMIT: Duration = Duration::from_secs(6 * 60 * 60);

/// The state of the service's own fill of the missing embeddings, in CPersona's words.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Fill {
    Disabled,
    Running,
    Queued,
    PausedBackend,
    Idle,
}

/// What a service answers of its embeddings under `vectors`, as far as it is read.
#[derive(Deserialize)]
struct Told {
    mode: String,
    state: String,
    /// Null where CPersona does not know which model a configured server runs.
    model: Option<String>,
    /// Whether another computer makes them. An earlier CPersona does not say.
    remote: Option<bool>,
    repair_busy: bool,
    backfill: Backfill,
}

#[derive(Deserialize)]
struct Backfill {
    state: Fill,
    done: u64,
    total: u64,
    remaining: u64,
    failed: u64,
}

/// What came of asking a store's service.
#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Said {
    /// It answered, and its CPersona is one that does not tell.
    Silent,
    /// None runs.
    Stopped,
    /// It cannot say just now, and can in a moment.
    Later,
    /// One runs, and what it says of them could not be read.
    Unreadable,
    /// The store is searched without them, as its settings say.
    Off,
    /// The store is searched without them, as there is no model yet.
    NotSetUp,
    /// The model is in place, and the CPersona that runs the service has no embedding server
    /// beside it, or is told to search another way. An AI app started that CPersona.
    NoServer,
    /// The same while the user keeps the embedding server stopped.
    Held {
        #[serde(skip)]
        model: Option<String>,
    },
    Counts {
        /// The screen has it from [`Answer::model`], also while the service is stopped.
        #[serde(skip)]
        model: Option<String>,
        #[serde(skip)]
        remote: Option<bool>,
        repairing: bool,
        fill: Fill,
        /// Whether nothing is known to be wrong with the embedding server: it is in use, is
        /// starting, or is started by its next use (`idle`), as right after the user started
        /// it again. The fill says that it waits for the server also then, until it looks
        /// again. Of one that was not asked yet (`unknown`) only that wait tells.
        server_ok: bool,
        done: u64,
        total: u64,
        remaining: u64,
        failed: u64,
    },
}

fn read(state: &serde_json::Value) -> Said {
    let Some(vectors) = state.get("vectors") else {
        return Said::Silent;
    };
    let Ok(told) = Told::deserialize(vectors) else {
        return Said::Unreadable;
    };
    match (told.mode.as_str(), told.state.as_str()) {
        (_, "held") => Said::Held { model: told.model },
        // The model was installed a moment ago, and the service has yet to take it up.
        // Until then it counts no record as one that lacks an embedding.
        ("none", "starting") => Said::Later,
        // Also of a service that ran with the model until its files were removed.
        (_, "not_set_up") => Said::NotSetUp,
        ("none", _) | (_, "off") => Said::Off,
        _ => Said::Counts {
            model: told.model,
            remote: told.remote,
            repairing: told.repair_busy,
            fill: told.backfill.state,
            server_ok: match told.state.as_str() {
                "in_use" | "starting" | "idle" => true,
                "unknown" => told.backfill.state != Fill::PausedBackend,
                _ => false,
            },
            done: told.backfill.done,
            total: told.backfill.total,
            remaining: told.backfill.remaining,
            failed: told.backfill.failed,
        },
    }
}

/// `said`, with what a service means that has nothing to make them with, where it is because
/// of its CPersona and not of the model. Its own words for it are not read, and the app can
/// look for the model itself (`in_place`).
fn told_apart(said: Said, in_place: impl FnOnce() -> bool) -> Said {
    match said {
        Said::NotSetUp if in_place() => Said::NoServer,
        said => said,
    }
}

fn ask(records: &[Record], store: &str) -> Said {
    match of_store(records, store, |r| service::get(r, "state", &[])) {
        Ok(state) => read(&state),
        // The service reads a few such states at a time.
        Err(ApiError::Http { status: 429, .. }) => Said::Later,
        Err(ApiError::Unreachable { .. }) => {
            let mut services = records.iter().filter(|r| r.serves(store));
            if services.any(service::answers) {
                Said::Unreadable
            } else {
                Said::Stopped
            }
        }
        Err(_) => Said::Unreadable,
    }
}

/// Whether a repair that ended left records without an embedding that nothing goes on with.
fn left_over(answer: &serde_json::Value) -> bool {
    let found = answer.get("issues").and_then(|v| v.as_array());
    let left =
        |issue: &serde_json::Value| issue.get("remaining").and_then(|v| v.as_u64()) > Some(0);
    answer.get("backfill_queued").and_then(|v| v.as_bool()) != Some(true)
        && found.is_some_and(|issues| issues.iter().any(left))
}

/// Have the store's service make the embeddings that are missing, and return once it has.
/// It goes on with that when this app ends meanwhile, and with what one run leaves over.
/// `wait` is how long its answer is waited for.
fn add(records: &[Record], store: &str, wait: Duration) -> Result<(), Stage> {
    let body = serde_json::json!({
        "checks": CHECKS, "dry_run": false, "continue_backfill": true,
    });
    let repair = |r: &Record| service::post_within(r, "repair", &body, wait);
    match of_store(records, store, repair) {
        Ok(answer) if left_over(&answer) => Err(Stage::Failed),
        Ok(_) => Ok(()),
        // Another repair runs.
        Err(ApiError::Http { status: 429, .. }) => Err(Stage::Busy),
        Err(_) => Err(Stage::Failed),
    }
}

/// What the app knows of a store's embeddings by itself.
#[derive(Default)]
struct Known {
    /// Whether the store's CPersona told of them when it was last read.
    tells: bool,
    /// The model it then named, where one is in use, and whether that runs on another
    /// computer.
    model: Option<String>,
    remote: Option<bool>,
    /// What the button's last press does, or could not do.
    press: Option<Stage>,
}

/// That of each store since the app began, by the path the screen has for it. A press is
/// kept here as the window can close while it runs.
#[derive(Default)]
pub struct Vectors(Mutex<HashMap<String, Known>>);

#[derive(Debug, PartialEq, Serialize)]
pub struct Answer {
    said: Said,
    /// Whether the store's CPersona is known to tell of its embeddings. Its version does
    /// not say so, and one that stopped cannot be asked.
    known: bool,
    model: Option<String>,
    remote: Option<bool>,
    press: Option<Stage>,
}

impl Vectors {
    fn hear(&self, store: &str, said: Said) -> Answer {
        let mut stores = self.0.lock().unwrap();
        let of = stores.entry(store.to_owned()).or_default();
        let mut tells = |tells, model: &Option<String>, remote| {
            (of.tells, of.model, of.remote) = (tells, model.clone(), remote);
        };
        match &said {
            Said::Silent => tells(false, &None, None),
            Said::Off | Said::NotSetUp | Said::NoServer => tells(true, &None, None),
            Said::Held { model } => tells(true, model, None),
            Said::Counts { model, remote, .. } => tells(true, model, *remote),
            Said::Stopped | Said::Later | Said::Unreadable => {}
        }
        // Whatever the press did not do was done since.
        if matches!(said, Said::Counts { remaining: 0, .. }) && of.press != Some(Stage::Doing) {
            of.press = None;
        }
        Answer {
            said,
            known: of.tells,
            model: of.model.clone(),
            remote: of.remote,
            press: of.press,
        }
    }

    /// Whether a press runs now, for any store.
    pub fn any_press(&self) -> bool {
        let stores = self.0.lock().unwrap();
        stores.values().any(|of| of.press == Some(Stage::Doing))
    }

    /// Run `add` for `store`, unless a press for it runs already.
    fn press(&self, store: &str, add: impl FnOnce() -> Result<(), Stage>) {
        let now = |press| {
            let mut stores = self.0.lock().unwrap();
            let of = stores.entry(store.to_owned()).or_default();
            std::mem::replace(&mut of.press, press)
        };
        if now(Some(Stage::Doing)) != Some(Stage::Doing) {
            now(add().err());
        }
    }
}

/// What `store`'s service says of its embeddings now.
#[tauri::command]
pub async fn vectors(app: AppHandle, store: String) -> Result<Answer, ApiError> {
    with_records(app.clone(), move |_, records| {
        let said = told_apart(ask(&records, &store), || embedding::in_place(&app));
        Ok(app.state::<Vectors>().hear(&store, said))
    })
    .await
}

/// Have `store`'s service make the embeddings that are missing. Returns when that is over;
/// what came of it is in the next answer. For a server on another computer it is refused at
/// once, as nothing is noted of one here.
#[tauri::command]
pub async fn vectors_add(app: AppHandle, store: String) -> Result<(), ApiError> {
    on_this_computer(&store)?;
    with_records(app.clone(), move |_, records| {
        app.state::<Vectors>()
            .press(&store, || add(&records, &store, REPAIR_LIMIT));
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests;
