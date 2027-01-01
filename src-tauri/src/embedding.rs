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
//!   how far it is, without starting another program. A question asked while a run is
//!   about to begin waits until it has, so no answer says that nothing runs then.
//! - What the last check of the whole files found. The command's quick answer compares
//!   only sizes, so it would call a file damaged a moment ago ready again. This is kept
//!   until the app ends; after that the sizes are all that is known, and the answer says
//!   so by naming no time of a check.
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
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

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
    /// The names of the files that are missing or of another size, when it is incomplete.
    #[serde(default, skip_serializing)]
    missing: Vec<String>,
    /// The names of the files whose hash differs, when it is damaged.
    #[serde(default, skip_serializing)]
    damaged: Vec<String>,
}

impl Found {
    fn none(state: State) -> Found {
        Found {
            state,
            model: None,
            dir: None,
            missing: Vec::new(),
            damaged: Vec::new(),
        }
    }

    /// Whether a download replaces the file `name`, if one is in place. Which files of an
    /// outdated model it keeps is not known, so each counts as one it does not.
    fn replaces(&self, name: &str) -> bool {
        self.state == State::Outdated
            || self.missing.iter().any(|file| file == name)
            || self.damaged.iter().any(|file| file == name)
    }

    /// The model's bytes in its folder: all of it when it is ready, else what a download
    /// does not have to fetch again.
    fn received(&self) -> u64 {
        let Some(dir) = &self.dir else {
            return 0;
        };
        match self.state {
            // What a download that was cut short left beside a file is no part of it.
            State::Ready => files(dir).0.values().map(|(len, _)| len).sum(),
            _ => Meter::new(self, dir, None).held(),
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

/// How far a run is: the model's bytes that need no fetching any more, of how many. A
/// check of the whole files has no amount to report, so its total is None.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Progress {
    received: u64,
    total: Option<u64>,
    stage: Stage,
}

/// A file in place: its size and when it was last written, which tells it from the one
/// that replaces it.
type Placed = (u64, Option<SystemTime>);

/// The files in `dir`, those in place and those coming in, each by the name of its place.
/// The command writes a file it fetches beside that, as `<name>.part`.
fn files(dir: &Path) -> (BTreeMap<String, Placed>, BTreeMap<String, u64>) {
    let (mut placed, mut parts) = (BTreeMap::new(), BTreeMap::new());
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        match name.strip_suffix(".part") {
            Some(file) => {
                parts.insert(file.to_string(), meta.len());
            }
            None => {
                placed.insert(name, (meta.len(), meta.modified().ok()));
            }
        }
    }
    (placed, parts)
}

/// Measures a download. A file in place that it replaces counts for nothing, and what has
/// come in of the new one counts instead, until the new one is in its place.
struct Meter {
    dir: PathBuf,
    /// What the whole model takes, in bytes.
    total: Option<u64>,
    /// The files it replaces, as they were when it began.
    old: BTreeMap<String, Placed>,
}

impl Meter {
    /// For the download of the model `found` in `dir`, about to begin.
    fn new(found: &Found, dir: &Path, total: Option<u64>) -> Meter {
        let mut old = files(dir).0;
        old.retain(|name, _| found.replaces(name));
        Meter {
            dir: dir.to_path_buf(),
            total,
            old,
        }
    }

    fn held(&self) -> u64 {
        let (placed, parts) = files(&self.dir);
        let kept = placed.iter().filter(|(name, file)| {
            !parts.contains_key(*name) && self.old.get(*name) != Some(*file)
        });
        kept.map(|(_, (len, _))| len).chain(parts.values()).sum()
    }

    fn progress(&self) -> Progress {
        let held = self.held();
        Progress {
            received: self.total.map_or(held, |total| held.min(total)),
            total: self.total,
            stage: if self.total.is_some_and(|total| held >= total) {
                Stage::Verify
            } else {
                Stage::Download
            },
        }
    }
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

    fn busy() -> Failure {
        Failure::new(Reason::Busy, "the model is being fetched or checked")
    }
}

/// The reason a download stopped, from the command's words where the cause is its own
/// (cpersona/embedding_model.py), else from the system's. A host that refuses the request
/// (HTTP 4xx) was reached, so that is no fault of the network's.
fn reason_of(said: &str) -> Reason {
    if said.contains("did not match its SHA-256") {
        Reason::HashMismatch
    } else if said.contains("answered HTTP 5")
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
    /// The model's bytes in its folder now: all of it when it is ready, else what a
    /// download does not have to fetch again.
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

    /// What a download would fetch of a model in `state`, where there is anything to.
    fn offer_for(&self, state: State) -> Result<Option<Offer>, Failure> {
        match state {
            State::Ready | State::NotSetUp | State::Unavailable => Ok(None),
            _ => self.offer().map(Some),
        }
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

/// What the last check of the whole files found.
enum Checked {
    /// All of them match, as of then (seconds since 1970).
    Whole(u64),
    /// Some do not, as the command named them.
    Damaged(Found),
}

#[derive(Default)]
struct Known {
    run: Option<Run>,
    checked: Option<Checked>,
    failure: Option<Failure>,
}

/// What this process knows of the model beside what the command says.
#[derive(Default)]
pub struct Model {
    /// Held from asking the command for the state until the answer is there or the run it
    /// was asked for has begun, so that no one finds nothing running in between.
    asking: Mutex<()>,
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

    /// Whether the model is being fetched. A check of the whole files, which has no amount to
    /// report, only reads them, and can be made again.
    pub fn downloads(&self) -> bool {
        let known = self.known.lock().unwrap();
        let checks = |of: &Progress| of.stage == Stage::Verify && of.total.is_none();
        known.run.as_ref().is_some_and(|run| !checks(&run.progress))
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

    /// What there is to say of the model when the command found it as `found`, and when
    /// its whole files were last found to match. An answer that it is ready rests on the
    /// files' sizes alone, so damage the last check of the whole files found still stands.
    fn settle(&self, found: Found) -> (Found, Option<u64>) {
        match (found.state, &self.known.lock().unwrap().checked) {
            (State::Ready, Some(Checked::Damaged(damaged))) => (damaged.clone(), None),
            (State::Ready, Some(Checked::Whole(at))) => (found, Some(*at)),
            _ => (found, None),
        }
    }

    /// The model's state; with `verify`, by its whole files, when there are any to read.
    fn status(&self, cpersona: Option<&Cpersona>, verify: bool) -> Result<Answer, Failure> {
        let asking = self.asking.lock().unwrap();
        if let Some(answer) = self.in_progress() {
            return Ok(answer);
        }
        let mut found = match cpersona {
            Some(cpersona) => cpersona.look()?,
            None => Found::none(State::NotSetUp),
        };
        if let (Some(cpersona), true, State::Ready) = (cpersona, verify, found.state) {
            let (before, _) = self.settle(found);
            let run = Run {
                offer: cpersona.offer_for(before.state)?,
                progress: Progress {
                    received: before.received(),
                    total: None,
                    stage: Stage::Verify,
                },
                found: before,
            };
            let turn = self.begin(run).ok_or_else(Failure::busy)?;
            drop(asking);
            found = cpersona.check(&self.program)?;
            self.known.lock().unwrap().checked = match found.state {
                State::Ready => Some(Checked::Whole(now())),
                State::Damaged => Some(Checked::Damaged(found.clone())),
                _ => None,
            };
            drop(turn);
        }
        let (found, verified_at) = self.settle(found);
        let failure = {
            let mut known = self.known.lock().unwrap();
            if found.state == State::Ready {
                known.failure = None;
            }
            known.failure.clone()
        };
        let offer = match cpersona {
            Some(cpersona) => cpersona.offer_for(found.state)?,
            None => None,
        };
        Ok(Answer {
            received: found.received(),
            found,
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
        let asking = self.asking.lock().unwrap();
        if self.in_progress().is_some() {
            return Err(Failure::busy());
        }
        let cpersona = cpersona.ok_or_else(|| Failure::other("CPersona is not set up"))?;
        let (found, _) = self.settle(cpersona.look()?);
        let Some(dir) = &found.dir else {
            return Err(Failure::other(
                "the installed CPersona has no embedding command",
            ));
        };
        let offer = cpersona.offer()?;
        let meter = Meter::new(&found, dir, offer.total);
        let mut last = meter.progress();
        let run = Run {
            found,
            offer: Some(offer),
            progress: last.clone(),
        };
        let turn = self.begin(run).ok_or_else(Failure::busy)?;
        drop(asking);
        self.known.lock().unwrap().failure = None;
        report(&last);
        let mut tick = || {
            let progress = meter.progress();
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
                Ok(()) => known.checked = Some(Checked::Whole(now())),
                Err(failure) => known.failure = Some(failure.clone()),
            }
        }
        drop(turn);
        done.and_then(|()| self.status(Some(cpersona), false))
    }
}

/// Whether the model is in place, by its record and its files' sizes, as each CPersona that
/// is to use it asks. One that cannot be asked about is not.
pub fn in_place(app: &tauri::AppHandle) -> bool {
    let ready = |found: Found| found.state == State::Ready;
    let installed = Cpersona::installed(app).ok().flatten();
    installed.is_some_and(|cpersona| cpersona.look().is_ok_and(ready))
}

/// Stops the run in progress, as the app ends, and has none begin after it. The start of its
/// program is waited for up to `until`.
pub fn stop(app: &tauri::AppHandle, until: Instant) {
    app.state::<Model>().program.end(until);
}

/// The model's state as CPersona's command tells it, and how far a run in progress is.
/// With `verify` the whole files are read, about 0.6 GB, unless a run goes on already.
#[tauri::command]
pub async fn embedding_status(app: tauri::AppHandle, verify: bool) -> Result<Answer, Failure> {
    let asked = app.clone();
    let answer = tauri::async_runtime::spawn_blocking(move || {
        let cpersona = Cpersona::installed(&app)?;
        app.state::<Model>().status(cpersona.as_ref(), verify)
    })
    .await
    .unwrap_or_else(|e| Err(Failure::other(e)));
    asked.state::<Model>().program.told(answer).await
}

/// Downloads the model, reporting on [`PROGRESS_EVENT`], and answers its state after.
/// Call it only once the user has agreed to what `embedding_status` offers. It continues
/// a download that was cut short, and can be called again after any failure.
#[tauri::command]
pub async fn embedding_install(app: tauri::AppHandle) -> Result<Answer, Failure> {
    let asked = app.clone();
    let answer = tauri::async_runtime::spawn_blocking(move || {
        let cpersona = Cpersona::installed(&app)?;
        app.state::<Model>()
            .install(cpersona.as_ref(), &mut |progress| {
                let _ = app.emit(PROGRESS_EVENT, progress);
            })
    })
    .await
    .unwrap_or_else(|e| Err(Failure::other(e)));
    asked.state::<Model>().program.told(answer).await
}

#[cfg(test)]
mod tests;
