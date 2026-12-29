//! The app's own update: whether there is a newer version of it, and putting that in its place.
//!
//! - The app asks for the newest version once a day while that is turned on, and when the user
//!   asks. It only tells of a newer one. Nothing of it is fetched before the user agreed.
//! - What must not be cut off is looked for as the user agrees and again once the new version
//!   is there and checked. That is then kept until the work is over, and goes in by itself.
//! - Just before it goes in, a file is left for the next start ([`HandOver`]): that start opens
//!   the window, also where the app was started at login, and tells the page what became of it.
//!
//! The document that is asked for, the download, the signature and the swap are the updater
//! plugin's ([`plugin`]). All else is here, behind [`System`], so that a test can go through it
//! with nothing asked for and nothing replaced.
//!
//! On Windows the plugin starts an installer and ends the process, so the app's own work ends
//! before that ([`leave`]). Elsewhere it ends with the restart, once the new version is in place.

mod place;
mod plugin;

use std::fs;
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::ipc::Invoke;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_updater::Update;

use crate::remotes::net;
use crate::{AtWork, Work, general, provision, tray};
use place::Place;

/// The event the page is told a new [`State`] on.
const EVENT: &str = "update";

/// How long after one that succeeded the app looks again by itself, and after one that failed.
const DAY: u64 = 24 * 60 * 60;
const HOUR: u64 = 60 * 60;
/// How often it is seen whether that is due. A longer wait would not go on while the computer
/// sleeps.
const LOOK_EVERY: Duration = Duration::from_secs(300);

/// How often the page is told of a download.
const TELL_EVERY: Duration = Duration::from_millis(100);
/// How often it is seen whether the work that an update waits for is over.
const WAIT: Duration = Duration::from_secs(1);
/// The same for the swap that the end of the app waits for.
const SWAPPED_CHECK: Duration = Duration::from_millis(10);

/// The page's commands that begin what the end of the app would leave half done.
const BEGIN: [&str; 6] = [
    "connect_app",
    "disconnect_app",
    "embedding_install",
    "provision_run",
    "switch_app",
    "undo_switch",
];

/// Why it did not come to what was asked.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Reason {
    /// Nothing was reached, or it went silent.
    Offline,
    /// What answered did not give what was asked for.
    Answer,
    /// What came is not what was signed for the version it is said to be.
    Signature,
    /// The disk is full.
    Space,
    /// The app's place, or its data folder, cannot be written to.
    Write,
    Other,
}

impl Reason {
    fn of_writing(error: &io::Error) -> Reason {
        match error.kind() {
            ErrorKind::StorageFull | ErrorKind::QuotaExceeded => Reason::Space,
            _ => Reason::Write,
        }
    }
}

/// How far an update is.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum Stage {
    /// Nothing newer is known.
    Idle,
    Checking,
    /// The user can agree to it. `waits` is what kept it from beginning when they last did.
    Available {
        version: String,
        waits: Vec<Work>,
    },
    Downloading {
        version: String,
        done: u64,
        total: Option<u64>,
    },
    /// It is there and checked, and goes in once this work is over.
    Waiting {
        version: String,
        waits: Vec<Work>,
    },
    Installing {
        version: String,
    },
    /// `version` is the one that can still be agreed to, None where none is known.
    Failed {
        version: Option<String>,
        reason: Reason,
    },
}

impl Stage {
    /// Whether the user has agreed to an update and it goes on.
    fn goes_on(&self) -> bool {
        use Stage::*;
        matches!(
            self,
            Downloading { .. } | Waiting { .. } | Installing { .. }
        )
    }

    /// The version the user can agree to now.
    fn offers(&self) -> Option<&String> {
        match self {
            Stage::Available { version, .. } => Some(version),
            Stage::Failed { version, .. } => version.as_ref(),
            _ => None,
        }
    }
}

/// What the page is told.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct State {
    /// The version that runs.
    own: String,
    /// Whether the app looks for a newer one by itself.
    auto: bool,
    /// When a look last succeeded, in seconds.
    checked_at: Option<u64>,
    /// A newer version that is not for this system, or needs a newer one.
    unfit: Option<String>,
    /// For how many whole days those that it made by itself have failed.
    stale_days: u64,
    place: Place,
    stage: Stage,
}

/// What became of the update the user last agreed to.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct After {
    to: String,
    went_in: bool,
}

/// What the app leaves for the next start as an update goes in.
#[derive(Debug, Deserialize, Serialize)]
struct HandOver {
    from: String,
    to: String,
}

impl HandOver {
    /// Its place: beside the settings, in the app's data folder.
    fn beside(settings: &Path) -> PathBuf {
        settings.with_file_name("update.json")
    }

    fn leave(&self, file: &Path) -> io::Result<()> {
        if let Some(folder) = file.parent() {
            fs::create_dir_all(folder)?;
        }
        fs::write(file, serde_json::to_vec(self)?)
    }

    /// Reads the one that was left at `file` and takes it away. It says nothing to an app that
    /// is of neither version, as one that was installed by hand after that.
    fn take(file: &Path, own: &str) -> Option<After> {
        let left = fs::read(file).ok()?;
        if let Err(e) = fs::remove_file(file) {
            eprintln!("what the last update left could not be removed: {e}");
        }
        let left: HandOver = serde_json::from_slice(&left).ok()?;
        let went_in = own == left.to;
        (went_in || own == left.from).then_some(After {
            to: left.to,
            went_in,
        })
    }
}

/// A newer version, and what the plugin fetches it by.
#[derive(Clone)]
struct Offer<F> {
    version: String,
    by: F,
}

/// What a document that names a newer version says to this app.
enum Newer<F> {
    Fit(Offer<F>),
    /// The version is not for this system, or needs a newer one.
    Unfit(String),
}

/// Who asked for a look.
#[derive(Clone, Copy, Debug, PartialEq)]
enum By {
    App,
    User,
}

/// What is known now.
struct Now<F> {
    stage: Stage,
    /// The last that was found, for as long as nothing else was. There is one whenever a stage
    /// names a version.
    offer: Option<Offer<F>>,
    unfit: Option<String>,
    /// Who waits for the look that goes on.
    look: Option<By>,
    /// When the app last looked by itself, in seconds.
    looked: Option<u64>,
}

impl<F> Now<F> {
    /// Takes in what a document said, None where it named no newer version.
    fn take(&mut self, newer: Option<Newer<F>>) {
        (self.offer, self.unfit) = match newer {
            Some(Newer::Fit(offer)) => (Some(offer), None),
            Some(Newer::Unfit(version)) => (None, Some(version)),
            None => (None, None),
        };
        let Some(Offer { version, .. }) = &self.offer else {
            self.stage = Stage::Idle;
            return;
        };
        // One that is offered already keeps what a press waits for.
        let is_known = matches!(&self.stage, Stage::Available { version: of, .. } if of == version);
        if !is_known {
            self.stage = Stage::Available {
                version: version.clone(),
                waits: Vec::new(),
            };
        }
    }
}

/// All that the app keeps of its update while it runs.
pub struct Updates<F> {
    place: Place,
    now: Mutex<Now<F>>,
    /// Held while the page is told, so that the last it hears is what holds.
    telling: Mutex<()>,
    /// What became of the last update, until the page has asked.
    after: Mutex<Option<After>>,
    /// Whether the app is being replaced just now.
    swaps: AtomicBool,
    /// Whether the app ends, and is not to be replaced any more.
    ends: AtomicBool,
    /// Whether the app has ended its own work, with its window and its icon, for an installer.
    left: AtomicBool,
}

impl<F> Updates<F> {
    fn new(place: Place, after: Option<After>) -> Self {
        Updates {
            place,
            now: Mutex::new(Now {
                stage: Stage::Idle,
                offer: None,
                unfit: None,
                look: None,
                looked: None,
            }),
            telling: Mutex::default(),
            after: Mutex::new(after),
            swaps: AtomicBool::default(),
            ends: AtomicBool::default(),
            left: AtomicBool::default(),
        }
    }

    fn now(&self) -> MutexGuard<'_, Now<F>> {
        self.now.lock().unwrap()
    }
}

/// The app around an update, and the plugin's part of it, so that a test can stand in for both.
trait System: Sized {
    /// What the plugin fetches a version by.
    type Found: Clone;

    fn updates(&self) -> &Updates<Self::Found>;
    fn own(&self) -> String;
    /// The time of the clock, in seconds.
    fn time(&self) -> u64;
    fn settings(&self) -> Result<PathBuf, String>;
    /// Whether the user has begun to use the app: the first setup was finished, or a server on
    /// another computer added, which needs none.
    fn is_set_up(&self) -> bool;
    fn under_way(&self) -> Vec<Work>;

    /// Asks for the document that names the newest version. None where that is not newer than
    /// this one.
    fn look(&self) -> Result<Option<Value>, Reason>;
    /// What such a document says to this app. Nothing is asked for.
    fn read(&self, document: &Value) -> Result<Option<Newer<Self::Found>>, Reason>;
    /// Downloads and checks it. `told` gets how much there is of it, and of how much.
    fn fetch(
        &self,
        found: &Self::Found,
        told: &mut dyn FnMut(u64, Option<u64>),
    ) -> Result<Vec<u8>, Reason>;
    /// Puts it in the place of the app. On Windows this calls [`leave`] and ends the process.
    fn swap(&self, found: &Self::Found, new: &[u8]) -> Result<(), Reason>;

    fn tell(&self, state: State);
    /// What the user can agree to is another version now, or none.
    fn offers_another(&self);
    /// Do `work` beside what the app does now, which it would hold up.
    fn aside(&self, work: fn(&Self));
    fn wait(&self);
    /// Ends the app's own work, its window and its icon.
    fn end(&self);
    /// Starts the app again, and ends this one.
    fn restart(&self);
}

fn state<S: System>(system: &S) -> State {
    let checks = checks(system);
    let failing = checks.failing.filter(|_| checks.auto);
    let updates = system.updates();
    let (stage, unfit) = {
        let now = updates.now();
        (now.stage.clone(), now.unfit.clone())
    };
    State {
        own: system.own(),
        auto: checks.auto,
        checked_at: checks.succeeded,
        unfit,
        // Nothing for a clock that was set back since.
        stale_days: failing.map_or(0, |since| system.time().saturating_sub(since) / DAY),
        place: updates.place,
        stage,
    }
}

/// What the settings say, and without them what they say at first.
fn checks(system: &impl System) -> general::Checks {
    general::checks(&system.settings().unwrap_or_default())
}

/// Changes the settings with `change`.
fn keep(system: &impl System, change: impl FnOnce(&Path) -> io::Result<()>) {
    let kept = system.settings();
    let kept = kept.and_then(|file| change(&file).map_err(|e| e.to_string()));
    if let Err(e) = kept {
        eprintln!("what is known of the app's versions could not be kept: {e}");
    }
}

/// Tells the page how it stands.
fn tell(system: &impl System) {
    let _turn = system.updates().telling.lock().unwrap();
    system.tell(state(system));
}

/// Makes a `change` of what is known, and tells of it when it says that it made one.
fn change<S: System>(system: &S, change: impl FnOnce(&mut Now<S::Found>) -> bool) -> bool {
    let (changed, offers_another) = {
        let mut now = system.updates().now();
        let before = now.stage.offers().cloned();
        (change(&mut now), before.as_ref() != now.stage.offers())
    };
    if changed {
        tell(system);
    }
    if offers_another {
        system.offers_another();
    }
    changed
}

/// Has the page show `stage`, unless it does.
fn show(system: &impl System, stage: Stage) {
    change(system, |now| {
        let is_new = now.stage != stage;
        now.stage = stage;
        is_new
    });
}

/// Whether the app is to look by itself now.
fn is_due(system: &impl System) -> bool {
    let time = system.time();
    let passed = |since: Option<u64>, limit| {
        // A time that is yet to come was noted before the clock was set back.
        since.is_none_or(|since| time < since || time - since >= limit)
    };
    let checks = checks(system);
    let looked = system.updates().now().looked;
    let is_time = passed(checks.succeeded, DAY) && passed(looked, HOUR);
    checks.auto && is_time && system.is_set_up()
}

/// Looks for a newer version. Where one is offered already the page is not told that this goes
/// on, and the user can agree to that one all the while.
fn look<S: System>(system: &S, by: By) {
    if system.updates().place == Place::Development {
        return;
    }
    let mut before = Stage::Idle;
    let mut begins = false;
    change(system, |now| {
        if now.stage.goes_on() {
            return false;
        }
        begins = now.look.is_none();
        if begins || by == By::User {
            now.look = Some(by);
        }
        if by == By::App {
            now.looked = Some(system.time());
        }
        let is_shown = begins && now.stage.offers().is_none();
        if is_shown {
            before = std::mem::replace(&mut now.stage, Stage::Checking);
        }
        is_shown
    });
    if !begins {
        return;
    }
    let found = system.look().and_then(|document| {
        let Some(document) = document else {
            return Ok(None);
        };
        let newer = system.read(&document)?;
        Ok(newer.map(|newer| (document, newer)))
    });
    let time = system.time();
    match &found {
        Ok(found) => {
            let found = found.as_ref().map(|(document, _)| document);
            keep(system, |file| general::check_succeeded(file, time, found));
        }
        Err(_) if by == By::App => {
            let failing = checks(system).failing.filter(|since| *since <= time);
            let since = failing.unwrap_or(time);
            keep(system, |file| general::checks_fail(file, since));
        }
        Err(_) => {}
    }
    change(system, |now| {
        let by = now.look.take();
        // The user has agreed to the one that was offered meanwhile.
        if now.stage.goes_on() {
            return true;
        }
        match found {
            Ok(found) => now.take(found.map(|(_, newer)| newer)),
            Err(reason) if by == Some(By::User) => {
                let version = now.offer.as_ref().map(|offer| offer.version.clone());
                now.stage = Stage::Failed { version, reason };
            }
            // The page is told of these by how long they go on.
            Err(_) if now.stage == Stage::Checking => now.stage = before,
            Err(_) => {}
        }
        // Also when it is the same: the times are others.
        true
    });
}

/// As the app starts: what the last look found holds until the next, which can be a day away.
fn recall(system: &impl System) {
    let Some(document) = checks(system).found else {
        return;
    };
    match system.read(&document) {
        Ok(newer) => {
            change(system, |now| {
                now.take(newer);
                true
            });
        }
        // Another version of the app has kept it, in a form this one does not know.
        Err(_) => keep(system, general::forget_check),
    }
}

/// The user agrees to the version that is offered.
fn press<S: System>(system: &S) {
    if system.updates().place != Place::Ok {
        return;
    }
    let waits = system.under_way();
    let is_free = waits.is_empty();
    let mut is_followed = false;
    let is_offered = change(system, |now| {
        let Some(version) = now.stage.offers().cloned() else {
            return false;
        };
        is_followed = matches!(&now.stage, Stage::Available { waits, .. } if !waits.is_empty());
        now.stage = if is_free {
            Stage::Downloading {
                version,
                done: 0,
                total: None,
            }
        } else {
            Stage::Available { version, waits }
        };
        true
    });
    match is_offered {
        true if is_free => system.aside(go),
        true if !is_followed => system.aside(follow),
        _ => {}
    }
}

/// Tells the page what a press still waits for, until that is nothing.
fn follow<S: System>(system: &S) {
    loop {
        system.wait();
        let still = system.under_way();
        let is_over = still.is_empty();
        let mut is_other = false;
        change(system, |now| match &mut now.stage {
            Stage::Available { waits, .. } if !waits.is_empty() => {
                let is_new = *waits != still;
                *waits = still;
                is_new
            }
            _ => {
                is_other = true;
                false
            }
        });
        if is_over || is_other {
            return;
        }
    }
}

/// Fetches the version the user agreed to, and puts it in place.
fn go<S: System>(system: &S) {
    let Some(offer) = system.updates().now().offer.clone() else {
        return;
    };
    let Offer { version, by } = offer;
    if let Err(reason) = fetch(system, &version, &by).and_then(|new| {
        wait_for_work(system, &version);
        install(system, &version, &by, &new)
    }) {
        let version = Some(version);
        show(system, Stage::Failed { version, reason });
    }
}

fn fetch<S: System>(system: &S, version: &str, by: &S::Found) -> Result<Vec<u8>, Reason> {
    let mut told: Option<Instant> = None;
    system.fetch(by, &mut |done, total| {
        if told.is_none_or(|at| at.elapsed() >= TELL_EVERY) {
            told = Some(Instant::now());
            let version = version.to_owned();
            show(
                system,
                Stage::Downloading {
                    version,
                    done,
                    total,
                },
            );
        }
    })
}

/// A download takes minutes, in which other work can have begun.
fn wait_for_work(system: &impl System, version: &str) {
    loop {
        let waits = system.under_way();
        if waits.is_empty() {
            return;
        }
        let version = version.to_owned();
        show(system, Stage::Waiting { version, waits });
        system.wait();
    }
}

fn install<S: System>(system: &S, version: &str, by: &S::Found, new: &[u8]) -> Result<(), Reason> {
    let to = version.to_owned();
    show(
        system,
        Stage::Installing {
            version: to.clone(),
        },
    );
    let settings = system.settings().map_err(|_| Reason::Write)?;
    let file = HandOver::beside(&settings);
    let from = system.own();

    let updates = system.updates();
    // Said before it is looked whether the app ends, which says so before it looks for a swap:
    // so one of the two always sees the other.
    updates.swaps.store(true, Ordering::SeqCst);
    if updates.ends.load(Ordering::SeqCst) {
        updates.swaps.store(false, Ordering::SeqCst);
        return Ok(());
    }
    let left = HandOver { from, to }.leave(&file);
    let left = left.map_err(|e| Reason::of_writing(&e));
    let swapped = left.and_then(|()| system.swap(by, new));
    updates.swaps.store(false, Ordering::SeqCst);
    match swapped {
        // One that has no window and no icon any more is no use to the user. The next start
        // tells by what was left for it that the update did not go in.
        Err(_) if updates.left.load(Ordering::SeqCst) => system.restart(),
        Err(reason) => {
            let _ = fs::remove_file(&file);
            return Err(reason);
        }
        Ok(()) => system.restart(),
    }
    Ok(())
}

/// What the plugin has done just before it starts Windows' installer and ends the process.
fn leave(system: &impl System) {
    let updates = system.updates();
    updates.left.store(true, Ordering::SeqCst);
    // `end` is not to wait for the swap that waits for it.
    updates.swaps.store(false, Ordering::SeqCst);
    system.end();
}

/// `handler`, which does the page's commands, with those of [`BEGIN`] kept back while the app is
/// being replaced, as what is under way was looked for before that. Once the new version is in
/// place they are gone with the app, and nothing of them was begun. Where it does not go in,
/// they are done then.
pub fn keeps_back<R: Runtime>(
    handler: impl Fn(Invoke<R>) -> bool + Send + Sync + 'static,
) -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static {
    let handler = Arc::new(handler);
    move |invoke| {
        let app = invoke.message.webview_ref().app_handle().clone();
        if !BEGIN.contains(&invoke.message.command()) || !is_replaced(&app) {
            return handler(invoke);
        }
        let handler = handler.clone();
        thread::spawn(move || {
            while is_replaced(&app) {
                thread::sleep(SWAPPED_CHECK);
            }
            handler(invoke);
        });
        true
    }
}

/// Whether the app is being replaced, or was and is about to start again.
fn is_replaced<R: Runtime>(app: &AppHandle<R>) -> bool {
    let updates = app.try_state::<Updates<Update>>();
    updates.is_some_and(|updates| matches!(updates.now().stage, Stage::Installing { .. }))
}

/// The version the user can agree to now, for the icon's menu.
pub fn offered(app: &AppHandle) -> Option<String> {
    app.updates().now().stage.offers().cloned()
}

/// Before the app ends: has no swap begin any more, as the work it waits for ends with the app,
/// and waits up to `until` for one that is being made. Either would leave half an app behind.
pub fn end(app: &AppHandle, until: Instant) {
    if let Some(updates) = app.try_state::<Updates<Update>>() {
        end_swaps(&updates, until);
    }
}

fn end_swaps<F>(updates: &Updates<F>, until: Instant) {
    updates.ends.store(true, Ordering::SeqCst);
    while updates.swaps.load(Ordering::SeqCst) && Instant::now() < until {
        thread::sleep(SWAPPED_CHECK);
    }
}

/// Looks when that is due.
fn look_if_due(system: &impl System) {
    if is_due(system) {
        look(system, By::App);
    }
}

impl System for AppHandle {
    type Found = Update;

    fn updates(&self) -> &Updates<Update> {
        self.state::<Updates<Update>>().inner()
    }

    fn own(&self) -> String {
        self.package_info().version.to_string()
    }

    fn time(&self) -> u64 {
        let since = SystemTime::now().duration_since(UNIX_EPOCH);
        since.map_or(0, |since| since.as_secs())
    }

    fn settings(&self) -> Result<PathBuf, String> {
        general::settings_file(self)
    }

    fn is_set_up(&self) -> bool {
        // The last step of a setup writes it. What came of it since does not matter: a damaged
        // CPersona is one more reason for a newer app.
        let is_here = provision::launcher(self).is_ok_and(|(launcher, _)| launcher.exists());
        is_here || !crate::remotes::commands::ids(self).is_empty()
    }

    fn under_way(&self) -> Vec<Work> {
        crate::under_way(self)
    }

    fn look(&self) -> Result<Option<Value>, Reason> {
        reader(self)?.look()
    }

    fn read(&self, document: &Value) -> Result<Option<Newer<Update>>, Reason> {
        reader(self)?.read(document)
    }

    fn fetch(
        &self,
        found: &Update,
        told: &mut dyn FnMut(u64, Option<u64>),
    ) -> Result<Vec<u8>, Reason> {
        plugin::fetch(found, told)
    }

    fn swap(&self, found: &Update, new: &[u8]) -> Result<(), Reason> {
        plugin::swap(found, new)
    }

    fn tell(&self, state: State) {
        let _ = self.emit(EVENT, state);
    }

    fn offers_another(&self) {
        tray::look_again(self);
    }

    fn aside(&self, work: fn(&Self)) {
        let app = self.clone();
        thread::spawn(move || work(&app));
    }

    fn wait(&self) {
        thread::sleep(WAIT);
    }

    fn end(&self) {
        crate::end(self);
        // The plugin does this by itself only where it is given nothing else to do. It takes
        // the icon away, and has the next copy of the app not take this one for the running one.
        self.cleanup_before_exit();
    }

    fn restart(&self) {
        if self.updates().left.load(Ordering::SeqCst) {
            // All that comes before a restart was done.
            tauri::process::restart(&self.env());
        }
        // Not `restart`, which leaves the app's own end out when it is the main thread's, and
        // holds up any other.
        self.request_restart();
    }
}

fn reader(app: &AppHandle) -> Result<plugin::Reader, Reason> {
    let ended = app.clone();
    let reaching = plugin::reaching(net::system_proxy);
    plugin::Reader::new(app, reaching, move || leave(&ended))
}

/// As the app starts, before its window is there to ask. Returns whether the window is to open
/// whatever started the app: the user has pressed a button in the one before.
pub fn start(app: &AppHandle) -> bool {
    let place = Place::of(plugin::add(app), place::can_be_replaced(app));
    let settings = general::settings_file(app);
    let left = settings.map(|file| HandOver::take(&HandOver::beside(&file), &app.own()));
    let after = left.ok().flatten();
    let opens = after.is_some();
    app.manage(Updates::<Update>::new(place, after));
    if place != Place::Development {
        recall(app);
        let app = app.clone();
        thread::spawn(move || {
            loop {
                look_if_due(&app);
                thread::sleep(LOOK_EVERY);
            }
        });
    }
    opens
}

/// Does `work` away from the threads that answer the page, and answers how it stands then.
async fn with(
    app: AppHandle,
    work: impl FnOnce(&AppHandle) + Send + 'static,
) -> Result<State, String> {
    tauri::async_runtime::spawn_blocking(move || {
        work(&app);
        state(&app)
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn update_state(app: AppHandle) -> Result<State, String> {
    with(app, |_| ()).await
}

/// Has the app look for a newer version by itself, or not.
#[tauri::command]
pub async fn update_auto(app: AppHandle, on: bool) -> Result<State, String> {
    with(app, move |app| turn(app, on)).await
}

fn turn(system: &impl System, on: bool) {
    keep(system, |file| general::turn_checks(file, on));
    tell(system);
}

/// Looks for a newer version now, and answers once that is over, or at once where the app looks
/// already. The page is then told what came of that.
#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<State, String> {
    with(app, |app| look(app, By::User)).await
}

/// Puts the version that is offered in the place of this one. Only the user asks for this. It
/// answers as it begins, or with what it waits for.
#[tauri::command]
pub async fn update_press(app: AppHandle) -> Result<State, String> {
    with(app, press).await
}

/// Whether the page holds the text of a memory that is not saved yet.
#[tauri::command]
pub async fn update_draft(app: AppHandle, held: bool) {
    app.state::<AtWork>().set(Work::Draft, held);
}

/// Whether the page has the setup in hand: the user chooses at its steps, or a run of it goes
/// on, also between two of its jobs. What was chosen so far is only on the page.
#[tauri::command]
pub async fn update_setup(app: AppHandle, held: bool) {
    app.state::<AtWork>().set(Work::Setup, held);
}

/// What became of the last update, once: None when it is asked again, or there was none.
#[tauri::command]
pub async fn update_after(app: AppHandle) -> Option<After> {
    app.updates().after.lock().unwrap().take()
}

#[cfg(test)]
mod tests;
