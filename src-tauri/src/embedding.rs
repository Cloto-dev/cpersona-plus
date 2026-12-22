//! The embedding model: whether it is in place, and fetching it once the user agrees.
//!
//! CPersona keeps one model for the user, whatever the store, and what there is to know
//! about it: its files, where they come from, how large they are and their hashes. The
//! app runs CPersona's own command, `cpersona embedding`, and shows what it answers; it
//! reads no record of the command's and holds no list of files of its own.
//!
//! One rule covers every state: what the command says of the files is the truth, and
//! this process adds only what the command does not keep.
//!
//! - The run in progress, a download or a check of the whole files. There is one at a
//!   time, and while it goes on a question is answered with what was found before it and
//!   how far it is, without starting another program.
//! - What the last check of the whole files found. The command's quick answer compares
//!   only sizes, so it would call a file damaged a moment ago ready again.
//! - Why the last download stopped, until one succeeds or another begins.
//!
//! Nothing is downloaded but by [`embedding_install`], which a screen calls after the
//! user agreed. A download ends with the app ([`stop`]); what was fetched stays, and the
//! command continues from it the next time. Two downloads into one file would spoil it,
//! and one left running after the app quit could meet the next one.

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager};

use crate::provision::{self, Call, Host, Reason, Slot};

/// The event a running download reports its progress on, as [`Progress`].
pub const PROGRESS_EVENT: &str = "embedding-progress";

/// Runs `cpersona` with the arguments after it, if that CPersona has the `embedding`
/// command. One from before it takes the word for nothing and starts as an MCP server,
/// which starts the store's service, so whether the command is there is asked first. Both
/// happen in one process: a setup can switch the launcher between two.
const COMMAND: &str = "\
import importlib.util, sys
if importlib.util.find_spec('cpersona.embedding_model') is None:
    sys.exit(print('{\"state\": \"unavailable\"}'))
from cpersona.entry import run
run()
";

/// How long the command may take for an answer that reads no whole file.
const ASK_LIMIT: Duration = Duration::from_secs(60);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum State {
    /// The app has not set CPersona up.
    NotSetUp,
    /// The installed CPersona has no `embedding` command.
    Unavailable,
    /// Not agreed to, whatever files are there: a download that was cut short, too.
    Absent,
    /// Agreed to, but as other files than this CPersona uses.
    Outdated,
    /// A file is missing, or is of another size.
    Incomplete,
    /// A file's hash differs; only a check of the whole files tells.
    Damaged,
    Ready,
}

/// What the command says of the model. What else it says is not used.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Found {
    state: State,
    #[serde(default)]
    model: Option<String>,
    /// The folder the model is kept in.
    #[serde(default)]
    dir: Option<PathBuf>,
}

impl Found {
    fn none(state: State) -> Found {
        Found {
            state,
            model: None,
            dir: None,
        }
    }
}

/// What a download would fetch, as the command says it before it asks. The host and the
/// size are read from its sentence, and are None when it is worded another way; the
/// sentence itself is then what the user is asked to agree to.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Offer {
    host: Option<String>,
    /// In bytes, as exact as the sentence, which says whole MiB.
    total: Option<u64>,
    statement: String,
}

impl Offer {
    /// Reads `..., 563 MiB, from https://huggingface.co/Xenova/bge-m3 at ...`.
    fn read(statement: &str) -> Offer {
        let split = statement.split_once(" MiB, from https://");
        Offer {
            host: split
                .and_then(|(_, address)| address.split(['/', ' ']).next())
                .filter(|host| !host.is_empty())
                .map(str::to_string),
            total: split
                .and_then(|(before, _)| before.rsplit(' ').next()?.parse::<u64>().ok())
                .map(|mib| mib << 20),
            statement: statement.to_string(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Stage {
    Download,
    /// Nothing is left to fetch, and the command reads the files whole.
    Verify,
}

/// How far a run is: the model's bytes in its folder now, of how many. A check of the
/// whole files has no amount to report, so its total is None.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Progress {
    received: u64,
    total: Option<u64>,
    stage: Stage,
}

impl Progress {
    fn of_download(dir: &Path, total: Option<u64>) -> Progress {
        let held = held(dir);
        Progress {
            received: total.map_or(held, |total| held.min(total)),
            total,
            stage: if total.is_some_and(|total| held >= total) {
                Stage::Verify
            } else {
                Stage::Download
            },
        }
    }
}

/// The bytes of the model in `dir`. The command writes a file it fetches beside the
/// place it goes to, as `<name>.part`; while that is there it counts in the file's stead,
/// so a file fetched again counts from what is new.
fn held(dir: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    let mut sizes: BTreeMap<String, u64> = BTreeMap::new();
    for entry in entries.flatten() {
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        match name.strip_suffix(".part") {
            Some(file) => {
                sizes.insert(file.to_string(), meta.len());
            }
            None => {
                sizes.entry(name).or_insert(meta.len());
            }
        }
    }
    sizes.values().sum()
}

/// Why the command did not do what it was asked, with the last lines it said.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Failure {
    reason: Reason,
    detail: String,
}

impl Failure {
    fn new(reason: Reason, detail: &str) -> Failure {
        Failure {
            reason,
            detail: provision::redacted(detail),
        }
    }

    fn other(detail: impl std::fmt::Display) -> Failure {
        Failure::new(Reason::Other, &detail.to_string())
    }
}

/// The reason a download stopped, from the command's words where the cause is its own
/// (cpersona/embedding_model.py), else from the system's.
fn reason_of(said: &str) -> Reason {
    if said.contains("did not match its SHA-256") {
        Reason::HashMismatch
    } else if said.contains("answered HTTP ")
        || said.contains("run install again to continue")
        || (said.contains("fetching ") && said.contains(" failed: "))
    {
        Reason::Network
    } else {
        provision::reason_of(said)
    }
}

/// The answer to a screen.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Answer {
    /// `state`, `model` and `dir`.
    #[serde(flatten)]
    found: Found,
    /// The model's bytes in its folder now.
    received: u64,
    /// What a download would fetch; None while the model is ready, or when the command
    /// is not there to fetch it.
    offer: Option<Offer>,
    /// When the whole files were last found to match (seconds since 1970), if that was
    /// since the app started.
    verified_at: Option<u64>,
    running: Option<Progress>,
    /// Why the last download stopped, if it did not succeed.
    failure: Option<Failure>,
}

/// The installed CPersona, as far as running its command needs it.
struct Cpersona {
    python: PathBuf,
    env: Vec<(OsString, OsString)>,
}

impl Cpersona {
    fn installed(app: &tauri::AppHandle) -> Result<Option<Cpersona>, Failure> {
        let python = provision::installed_python(app).map_err(Failure::other)?;
        let env: Vec<_> = std::env::vars_os().collect();
        Ok(python.map(|python| Cpersona {
            python,
            env: provision::command_env(&env),
        }))
    }

    /// `cpersona embedding <words>`.
    fn call(&self, words: &[&str], limit: Option<Duration>) -> Call {
        let args = ["-P", "-c", COMMAND, "embedding"];
        Call {
            program: self.python.clone(),
            args: args.iter().chain(words).map(OsString::from).collect(),
            env: self.env.clone(),
            limit,
        }
    }

    fn answer(
        &self,
        slot: &Slot,
        words: &[&str],
        limit: Option<Duration>,
    ) -> Result<Found, Failure> {
        let out = Host
            .run_in(slot, &self.call(words, limit), &mut |_| {}, &mut || {})
            .map_err(|e| Failure::other(format!("CPersona could not be started: {e}")))?;
        // The exit code only says whether the model is ready, which the answer does too.
        serde_json::from_slice(&out.stdout).map_err(|e| {
            Failure::other(if out.stderr.is_empty() {
                format!("the answer of `cpersona embedding status` could not be read: {e}")
            } else {
                out.stderr
            })
        })
    }

    /// The model's state by its record and its files' sizes.
    fn look(&self) -> Result<Found, Failure> {
        self.answer(&Slot::default(), &["status", "--json"], Some(ASK_LIMIT))
    }

    /// The model's state by its whole files, read in the program kept in `slot`.
    fn check(&self, slot: &Slot) -> Result<Found, Failure> {
        self.answer(slot, &["status", "--verify", "--json"], None)
    }

    /// What `install` says it will fetch. Without `--yes`, and with no terminal to ask
    /// on, it says so and fetches nothing.
    fn offer(&self) -> Result<Offer, Failure> {
        let call = self.call(&["install"], Some(ASK_LIMIT));
        let out = Host
            .run_in(&Slot::default(), &call, &mut |_| {}, &mut || {})
            .map_err(|e| Failure::other(format!("CPersona could not be started: {e}")))?;
        let said = String::from_utf8_lossy(&out.stdout);
        if said.trim().is_empty() {
            return Err(Failure::other(out.stderr));
        }
        Ok(Offer::read(said.trim()))
    }
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// A run in progress, with what was known when it began.
struct Run {
    found: Found,
    offer: Option<Offer>,
    progress: Progress,
}

#[derive(Default)]
struct Known {
    run: Option<Run>,
    /// When the whole files were last read, and the state they were in.
    checked: Option<(u64, State)>,
    failure: Option<Failure>,
}

/// What this process knows of the model beside what the command says.
#[derive(Default)]
pub struct Model {
    known: Mutex<Known>,
    /// The run's program.
    program: Slot,
}

/// The one run there may be, until this is dropped.
struct Turn<'a>(&'a Model);

impl Drop for Turn<'_> {
    fn drop(&mut self) {
        self.0.known.lock().unwrap().run = None;
    }
}

impl Model {
    /// Takes the one run; None when another has it.
    fn begin(&self, run: Run) -> Option<Turn<'_>> {
        let mut known = self.known.lock().unwrap();
        if known.run.is_some() {
            return None;
        }
        known.run = Some(run);
        Some(Turn(self))
    }

    /// The answer while a run goes on.
    fn in_progress(&self) -> Option<Answer> {
        let known = self.known.lock().unwrap();
        known.run.as_ref().map(|run| Answer {
            found: run.found.clone(),
            received: run.progress.received,
            offer: run.offer.clone(),
            verified_at: None,
            running: Some(run.progress.clone()),
            failure: None,
        })
    }

    /// The model's state; with `verify`, by its whole files, when there are any to read.
    fn status(&self, cpersona: Option<&Cpersona>, verify: bool) -> Result<Answer, Failure> {
        if let Some(answer) = self.in_progress() {
            return Ok(answer);
        }
        let mut found = match cpersona {
            Some(cpersona) => cpersona.look()?,
            None => Found::none(State::NotSetUp),
        };
        let received = found.dir.as_deref().map_or(0, held);
        if let (Some(cpersona), true, State::Ready) = (cpersona, verify, found.state) {
            let run = Run {
                found: found.clone(),
                offer: None,
                progress: Progress {
                    received,
                    total: None,
                    stage: Stage::Verify,
                },
            };
            let Some(turn) = self.begin(run) else {
                return self.status(Some(cpersona), false);
            };
            found = cpersona.check(&self.program)?;
            self.known.lock().unwrap().checked = Some((now(), found.state));
            drop(turn);
        }
        let mut verified_at = None;
        let failure = {
            let mut known = self.known.lock().unwrap();
            if found.state == State::Ready {
                match known.checked {
                    Some((_, State::Damaged)) => found.state = State::Damaged,
                    Some((at, State::Ready)) => verified_at = Some(at),
                    _ => {}
                }
            }
            if found.state == State::Ready {
                known.failure = None;
            }
            known.failure.clone()
        };
        let offer = match (cpersona, found.state) {
            (_, State::Ready | State::NotSetUp | State::Unavailable) | (None, _) => None,
            (Some(cpersona), _) => Some(cpersona.offer()?),
        };
        Ok(Answer {
            found,
            received,
            offer,
            verified_at,
            running: None,
            failure,
        })
    }

    /// Fetches the model, or what is missing or damaged of it. The user has agreed.
    fn install(
        &self,
        cpersona: Option<&Cpersona>,
        report: &mut dyn FnMut(&Progress),
    ) -> Result<Answer, Failure> {
        let busy = || Failure::new(Reason::Busy, "the model is being fetched or checked");
        if self.in_progress().is_some() {
            return Err(busy());
        }
        let cpersona = cpersona.ok_or_else(|| Failure::other("CPersona is not set up"))?;
        let found = cpersona.look()?;
        let Some(dir) = found.dir.clone() else {
            return Err(Failure::other(
                "the installed CPersona has no embedding command",
            ));
        };
        let offer = cpersona.offer()?;
        let total = offer.total;
        let mut last = Progress::of_download(&dir, total);
        let run = Run {
            found,
            offer: Some(offer),
            progress: last.clone(),
        };
        let turn = self.begin(run).ok_or_else(busy)?;
        self.known.lock().unwrap().failure = None;
        report(&last);
        let mut tick = || {
            let progress = Progress::of_download(&dir, total);
            if progress != last {
                if let Some(run) = &mut self.known.lock().unwrap().run {
                    run.progress = progress.clone();
                }
                report(&progress);
                last = progress;
            }
        };
        let call = cpersona.call(&["install", "--yes"], None);
        let out = Host.run_in(&self.program, &call, &mut |_| {}, &mut tick);
        let done = match out {
            Ok(out) if out.success => Ok(()),
            Ok(out) => Err(Failure::new(reason_of(&out.stderr), &out.stderr)),
            Err(e) => Err(Failure::other(format!(
                "CPersona could not be started: {e}"
            ))),
        };
        {
            let mut known = self.known.lock().unwrap();
            match &done {
                // The command puts a file in place only when its hash matches.
                Ok(()) => known.checked = Some((now(), State::Ready)),
                Err(failure) => known.failure = Some(failure.clone()),
            }
        }
        drop(turn);
        done.and_then(|()| self.status(Some(cpersona), false))
    }
}

/// Stops the run in progress, as the app ends.
pub fn stop(app: &tauri::AppHandle) {
    provision::stop(&app.state::<Model>().program);
}

/// The model's state as CPersona's command tells it, and how far a run in progress is.
/// With `verify` the whole files are read, about 0.6 GB, unless a run goes on already.
#[tauri::command]
pub async fn embedding_status(app: tauri::AppHandle, verify: bool) -> Result<Answer, Failure> {
    tauri::async_runtime::spawn_blocking(move || {
        let cpersona = Cpersona::installed(&app)?;
        app.state::<Model>().status(cpersona.as_ref(), verify)
    })
    .await
    .unwrap_or_else(|e| Err(Failure::other(e)))
}

/// Downloads the model, reporting on [`PROGRESS_EVENT`], and answers its state after.
/// Call it only once the user has agreed to what `embedding_status` offers. It continues
/// a download that was cut short, and can be called again after any failure.
#[tauri::command]
pub async fn embedding_install(app: tauri::AppHandle) -> Result<Answer, Failure> {
    tauri::async_runtime::spawn_blocking(move || {
        let cpersona = Cpersona::installed(&app)?;
        app.state::<Model>()
            .install(cpersona.as_ref(), &mut |progress| {
                let _ = app.emit(PROGRESS_EVENT, progress);
            })
    })
    .await
    .unwrap_or_else(|e| Err(Failure::other(e)))
}

#[cfg(test)]
mod tests;
